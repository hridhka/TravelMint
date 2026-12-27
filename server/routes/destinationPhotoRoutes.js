import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";

const router = express.Router();
const photoCache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_LOCATION_LENGTH = 120;
const CACHE_VERSION = "location-title-v5";
const UNSPLASH_API_URL = "https://api.unsplash.com/search/photos";
const LOCATION_FIELDS = [
  "landmark",
  "city",
  "destination",
  "location",
  "country",
];
const LOCATION_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "adventure",
  "adventures",
  "architecture",
  "escape",
  "escapes",
  "getaway",
  "holiday",
  "holidays",
  "journey",
  "journeys",
  "city",
  "country",
  "destination",
  "landscape",
  "landscapes",
  "in",
  "landmark",
  "landmarks",
  "of",
  "on",
  "photograph",
  "photography",
  "photo",
  "retreat",
  "royal",
  "region",
  "state",
  "summer",
  "the",
  "town",
  "tour",
  "trail",
  "travel",
  "trip",
  "vacation",
  "vacations",
]);
const WEAK_PLACE_WORDS = new Set([
  "beach",
  "bridge",
  "city",
  "gate",
  "hill",
  "hills",
  "island",
  "islands",
  "lake",
  "lakes",
  "mountain",
  "mountains",
  "river",
  "square",
  "temple",
  "tower",
  "valley",
  "view",
]);
const GEOGRAPHIC_ALIASES = [
  {
    aliases: ["usa", "u s a", "united states", "united states of america"],
    name: "United States",
    kind: "country",
  },
  {
    aliases: ["himalayan", "himalaya", "himalayas"],
    name: "Himalayas",
    country: "India",
    kind: "region",
    broad: true,
  },
  {
    aliases: ["manali"],
    name: "Manali",
    country: "India",
    kind: "city",
  },
  {
    aliases: ["spiti", "spiti valley"],
    name: "Spiti Valley",
    country: "India",
    kind: "region",
  },
  {
    aliases: ["rajasthan"],
    name: "Rajasthan",
    country: "India",
    kind: "region",
  },
  {
    aliases: ["venice", "venezia"],
    name: "Venice",
    country: "Italy",
    kind: "city",
  },
  {
    aliases: ["europe", "european"],
    name: "Europe",
    kind: "region",
    broad: true,
  },
  {
    aliases: ["india"],
    name: "India",
    kind: "country",
  },
  {
    aliases: ["italy", "italia"],
    name: "Italy",
    kind: "country",
  },
];
const MAX_SEARCH_QUERIES = 6;

const normalizeLocation = (value) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const containsPhrase = (text, phrase) =>
  ` ${text} `.includes(` ${phrase} `);

const getLocationTokens = (value) =>
  normalizeLocation(value)
    .split(" ")
    .filter(
      (token) =>
        token.length >= 2 && !LOCATION_STOP_WORDS.has(token)
    );

const FIELD_PRIORITY = {
  landmark: 120,
  city: 110,
  destination: 100,
  location: 90,
  country: 80,
};
const KIND_PRIORITY = {
  city: 30,
  region: 20,
  place: 10,
  country: 0,
};
const ALIAS_MATCHERS = GEOGRAPHIC_ALIASES.flatMap((entry) =>
  entry.aliases.map((alias) => ({
    ...entry,
    aliasTokens: normalizeLocation(alias).split(" "),
  }))
).sort((left, right) => right.aliasTokens.length - left.aliasTokens.length);

const getReferralUrl = (value) => {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !["unsplash.com", "www.unsplash.com"].includes(url.hostname)
    ) {
      return null;
    }

    url.searchParams.set("utm_source", "travelmint");
    url.searchParams.set("utm_medium", "referral");
    return url.toString();
  } catch {
    return null;
  }
};

const getCacheKey = (locations) =>
  JSON.stringify(
    [
      CACHE_VERSION,
      ...Object.entries(locations).map(([field, value]) => [
        field,
        normalizeLocation(value),
      ]),
    ]
  );

const getCachedPhoto = (cacheKey) => {
  const cached = photoCache.get(cacheKey);
  if (!cached) return null;

  if (cached.expiresAt <= Date.now()) {
    photoCache.delete(cacheKey);
    return null;
  }

  photoCache.delete(cacheKey);
  photoCache.set(cacheKey, cached);
  return cached.photo;
};

const cachePhoto = (cacheKey, photo) => {
  const now = Date.now();
  for (const [key, entry] of photoCache) {
    if (entry.expiresAt <= now) photoCache.delete(key);
  }

  while (photoCache.size >= MAX_CACHE_ENTRIES) {
    photoCache.delete(photoCache.keys().next().value);
  }

  photoCache.set(cacheKey, {
    photo,
    expiresAt:
      now + (photo.image ? CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
  });
};

const addLocationCandidate = (candidates, candidate) => {
  const existing = candidates.find(
    (item) =>
      normalizeLocation(item.name) === normalizeLocation(candidate.name) &&
      item.isCountry === candidate.isCountry
  );

  if (!existing) {
    candidates.push(candidate);
    return;
  }

  existing.priority = Math.max(existing.priority, candidate.priority);
  existing.country ||= candidate.country;
  existing.broad = existing.broad && candidate.broad;
  existing.aliases = [...new Set([...existing.aliases, ...candidate.aliases])];
};

const splitLocationSegments = (value) =>
  value
    .split(/[,;|/&]+|\s+(?:and|or)\s+|\s+[–—-]\s+/i)
    .map((segment) => segment.trim())
    .filter(Boolean);

const extractLocationCandidates = (locations) => {
  const candidates = [];

  for (const field of LOCATION_FIELDS) {
    const value = locations[field];
    if (!value) continue;

    for (const segment of splitLocationSegments(value)) {
      const tokens = normalizeLocation(segment).split(" ").filter(Boolean);
      const consumed = new Set();

      for (const matcher of ALIAS_MATCHERS) {
        for (
          let start = 0;
          start <= tokens.length - matcher.aliasTokens.length;
          start += 1
        ) {
          const matchesAlias = matcher.aliasTokens.every(
            (token, index) =>
              !consumed.has(start + index) &&
              tokens[start + index] === token
          );
          if (!matchesAlias) continue;

          matcher.aliasTokens.forEach((_, index) =>
            consumed.add(start + index)
          );
          const isCountry =
            field === "country" || matcher.kind === "country";
          const kind = isCountry ? "country" : matcher.kind;
          addLocationCandidate(candidates, {
            name: matcher.name,
            aliases: matcher.aliases,
            country: matcher.country || "",
            kind,
            isCountry,
            broad: Boolean(matcher.broad),
            priority:
              FIELD_PRIORITY[field] +
              KIND_PRIORITY[kind] -
              (matcher.broad ? 10 : 0),
          });
        }
      }

      const remainingTokens = tokens.filter(
        (token, index) =>
          !consumed.has(index) &&
          token.length >= 2 &&
          !LOCATION_STOP_WORDS.has(token)
      );

      if (remainingTokens.length === 0) continue;

      const name = remainingTokens.join(" ");
      const isCountry = field === "country";
      const kind = isCountry ? "country" : "place";
      addLocationCandidate(candidates, {
        name,
        aliases: [name],
        country: "",
        kind,
        isCountry,
        broad: false,
        priority: FIELD_PRIORITY[field] + KIND_PRIORITY[kind],
      });
    }
  }

  return candidates;
};

const getCountryNames = (candidates) =>
  [...new Set(
    candidates
      .flatMap((candidate) =>
        candidate.isCountry
          ? [candidate.name]
          : candidate.country
            ? [candidate.country]
            : []
      )
      .filter(Boolean)
  )];

const getSearchQueries = (candidates) => {
  const places = candidates
    .filter((candidate) => !candidate.isCountry)
    .sort((left, right) => right.priority - left.priority);
  const primaryPlaces = places.filter((candidate) => !candidate.broad);
  const focusedPlaces = primaryPlaces.length > 0 ? primaryPlaces : places;
  const countryNames = getCountryNames(candidates);
  const queries = [];

  const addQuery = (names, suffix) => {
    const parts = [];

    for (const name of [...names, ...countryNames]) {
      const normalized = normalizeLocation(name);
      if (!normalized) continue;

      const broaderPartIndex = parts.findIndex((part) =>
        containsPhrase(normalized, normalizeLocation(part))
      );
      if (broaderPartIndex >= 0) {
        parts[broaderPartIndex] = name;
        continue;
      }

      if (
        parts.some((part) =>
          containsPhrase(normalizeLocation(part), normalized)
        )
      ) {
        continue;
      }

      parts.push(name);
    }

    if (parts.length === 0) return;
    const query = `${parts.join(", ")} ${suffix}`;
    if (!queries.includes(query)) queries.push(query);
  };

  if (focusedPlaces.length > 0) {
    addQuery(focusedPlaces.map((candidate) => candidate.name), "travel destination landmark");
  } else {
    addQuery(countryNames, "landmarks landscapes");
  }

  const alternatives = [
    ...focusedPlaces,
    ...places.filter((candidate) => candidate.broad),
  ];
  for (const candidate of alternatives) {
    if (queries.length >= MAX_SEARCH_QUERIES) break;

    const originalCountryNames = getCountryNames(candidates);
    addQuery([candidate.name], "landmarks landscapes");
    if (queries.length >= MAX_SEARCH_QUERIES) break;

    if (originalCountryNames.length === 0) {
      addQuery([candidate.name], "travel destination landmark");
    }
  }

  if (queries.length < MAX_SEARCH_QUERIES && countryNames.length > 0) {
    addQuery(countryNames, "travel destination landmark");
  }

  return queries.slice(0, MAX_SEARCH_QUERIES);
};

const getPhotoMatchScore = (photo, candidates) => {
  const tagTitles = Array.isArray(photo.tags)
    ? photo.tags.map((tag) => tag?.title)
    : [];
  const metadata = [
    photo.alt_description,
    photo.description,
    photo.location?.name,
    photo.location?.city,
    photo.location?.country,
    ...tagTitles,
  ]
    .filter((value) => typeof value === "string")
    .join(" ");
  const normalizedMetadata = normalizeLocation(metadata);
  const metadataTokens = new Set(normalizedMetadata.split(" "));
  const places = candidates.filter((candidate) => !candidate.isCountry);
  const specificPlaces = places.filter((candidate) => !candidate.broad);
  const matchCandidates =
    specificPlaces.length > 0
      ? specificPlaces
      : places.length > 0
        ? places
        : candidates;

  return matchCandidates.reduce((highestScore, candidate) => {
    const aliases = [...new Set([candidate.name, ...candidate.aliases])];
    let aliasScore = 0;

    for (const alias of aliases) {
      const normalizedAlias = normalizeLocation(alias);
      const tokens = getLocationTokens(alias);
      if (tokens.length === 0) continue;

      if (containsPhrase(normalizedMetadata, normalizedAlias)) {
        aliasScore = Math.max(aliasScore, 40 + tokens.length * 10);
        continue;
      }

      const matchedTokens = tokens.filter((token) =>
        metadataTokens.has(token)
      );
      const minimumMatches =
        tokens.length === 1 ? 1 : Math.ceil(tokens.length / 2);
      const hasMeaningfulMatch = matchedTokens.some(
        (token) => !WEAK_PLACE_WORDS.has(token)
      );
      const countryMatch =
        candidate.isCountry &&
        matchedTokens.length === tokens.length;

      if (
        matchedTokens.length < minimumMatches ||
        (candidate.isCountry && !countryMatch) ||
        (!candidate.isCountry && !hasMeaningfulMatch)
      ) {
        continue;
      }

      aliasScore = Math.max(
        aliasScore,
        matchedTokens.length * 10 + (hasMeaningfulMatch ? 15 : 0)
      );
    }

    if (aliasScore === 0) return highestScore;

    const countryTokens = getLocationTokens(candidate.country);
    const hasCountryContext =
      countryTokens.length > 0 &&
      countryTokens.every((token) => metadataTokens.has(token));
    const score =
      candidate.priority + aliasScore + (hasCountryContext ? 5 : 0);

    return Math.max(highestScore, score);
  }, 0);
};

export async function getDestinationPhoto(req, res) {
  const locations = {};

  for (const field of LOCATION_FIELDS) {
    const value = req.query[field];
    if (value === undefined) {
      locations[field] = "";
      continue;
    }

    if (typeof value !== "string") {
      return res.status(400).json({
        message: `The ${field} must be a single text value.`,
        image: null,
      });
    }

    const cleanValue = value.trim().replace(/\s+/g, " ");
    if (cleanValue.length > MAX_LOCATION_LENGTH) {
      return res.status(400).json({
        message: `The ${field} is too long.`,
        image: null,
      });
    }

    locations[field] = cleanValue;
  }

  if (!Object.values(locations).some(Boolean)) {
    return res.status(400).json({
      message: "A destination is required.",
      image: null,
    });
  }

  const cacheKey = getCacheKey(locations);
  const cachedPhoto = getCachedPhoto(cacheKey);
  if (cachedPhoto) {
    res.set("Cache-Control", "private, max-age=300");
    return res.json(cachedPhoto);
  }

  const locationCandidates = extractLocationCandidates(locations);
  const searchQueries = getSearchQueries(locationCandidates);

  if (searchQueries.length === 0) {
    const result = { image: null, reason: "no-location-match" };
    cachePhoto(cacheKey, result);
    res.set("Cache-Control", "private, max-age=300");
    return res.json(result);
  }

  const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!accessKey) {
    console.error("UNSPLASH_ACCESS_KEY is not configured.");
    return res.status(503).json({
      message: "Destination photo search is not configured.",
      image: null,
    });
  }

  const searchUrl = new URL(UNSPLASH_API_URL);
  searchUrl.searchParams.set("orientation", "landscape");
  searchUrl.searchParams.set("per_page", "10");
  searchUrl.searchParams.set("order_by", "relevant");
  searchUrl.searchParams.set("content_filter", "high");

  try {
    for (const query of searchQueries) {
      searchUrl.searchParams.set("query", query);
      const response = await fetch(searchUrl, {
        headers: {
          Authorization: `Client-ID ${accessKey}`,
          "Accept-Version": "v1",
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!response.ok) {
        console.error(
          "UNSPLASH PHOTO SEARCH ERROR:",
          response.status,
          response.statusText
        );

        return res.status(response.status === 429 ? 503 : 502).json({
          message: "Could not retrieve destination photo.",
          image: null,
        });
      }

      const payload = await response.json();
      const photo = (Array.isArray(payload.results) ? payload.results : [])
        .reduce(
          (bestMatch, candidate) => {
            if (
              typeof candidate?.urls?.regular !== "string" ||
              !candidate.urls.regular.startsWith(
                "https://images.unsplash.com/"
              ) ||
              typeof candidate?.user?.name !== "string" ||
              typeof candidate?.links?.html !== "string" ||
              !getReferralUrl(candidate.links.html)
            ) {
              return bestMatch;
            }

            const score = getPhotoMatchScore(candidate, locationCandidates);
            return score > bestMatch.score
              ? { photo: candidate, score }
              : bestMatch;
          },
          { photo: null, score: 0 }
        ).photo;

      if (!photo) continue;

      const result = {
        image: photo.urls.regular,
        photographer: photo.user.name.trim(),
        photographerUrl: getReferralUrl(photo.user.links?.html),
        photoLink: getReferralUrl(photo.links.html),
      };

      cachePhoto(cacheKey, result);
      res.set("Cache-Control", "private, max-age=300");
      return res.json(result);
    }

    const result = { image: null, reason: "no-location-match" };
    cachePhoto(cacheKey, result);
    res.set("Cache-Control", "private, max-age=300");
    return res.json(result);
  } catch (error) {
    const timedOut =
      error?.name === "TimeoutError" || error?.name === "AbortError";
    console.error(
      "UNSPLASH PHOTO SEARCH ERROR:",
      timedOut ? "request timed out" : error.message
    );

    return res.status(timedOut ? 504 : 502).json({
      message: "Could not retrieve destination photo.",
      image: null,
    });
  }
}

router.get("/photo", authMiddleware, getDestinationPhoto);

export default router;
