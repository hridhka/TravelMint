import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";

const router = express.Router();
const photoCache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_LOCATION_LENGTH = 120;
const CACHE_VERSION = "location-match-v4";
const UNSPLASH_API_URL = "https://api.unsplash.com/search/photos";
const LOCATION_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "architecture",
  "city",
  "country",
  "destination",
  "famous",
  "in",
  "landmark",
  "landmarks",
  "of",
  "on",
  "photograph",
  "photography",
  "photo",
  "region",
  "state",
  "the",
  "town",
  "travel",
]);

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

const buildSearchQuery = (locations) => {
  const parts = [];

  for (const field of [
    "landmark",
    "city",
    "destination",
    "location",
    "country",
  ]) {
    const value = locations[field];
    if (!value) continue;

    const normalized = normalizeLocation(value);
    const broaderPartIndex = parts.findIndex((part) =>
      containsPhrase(normalized, normalizeLocation(part))
    );

    if (broaderPartIndex >= 0) {
      parts[broaderPartIndex] = value;
      continue;
    }

    if (
      parts.some((part) =>
        containsPhrase(normalizeLocation(part), normalized)
      )
    ) {
      continue;
    }

    parts.push(value);
  }

  return `${parts.join(", ")} travel destination landmark`;
};

const getLocationMatchGroups = (locations) => {
  const countryTokens = new Set(getLocationTokens(locations.country));
  const placeGroups = ["landmark", "city", "destination", "location"]
    .map((field, index) => ({
      priority: 100 - index * 10,
      tokens: getLocationTokens(locations[field]).filter(
        (token) => !countryTokens.has(token)
      ),
    }))
    .filter(({ tokens }) => tokens.length > 0);

  const countryGroup = getLocationTokens(locations.country);
  return [
    ...placeGroups,
    ...(countryGroup.length > 0
      ? [{ priority: 10, tokens: countryGroup }]
      : []),
  ];
};

const getPhotoMatchScore = (photo, locationGroups) => {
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
  const metadataTokens = new Set(normalizeLocation(metadata).split(" "));

  return locationGroups.reduce((highestScore, group) => {
    const matchedTokens = group.tokens.filter((token) =>
      metadataTokens.has(token)
    );
    const minimumMatches =
      group.tokens.length === 1
        ? 1
        : Math.ceil(group.tokens.length / 2);

    if (matchedTokens.length < minimumMatches) return highestScore;

    const score = group.priority + matchedTokens.length * 5;
    return Math.max(highestScore, score);
  }, 0);
};

export async function getDestinationPhoto(req, res) {
  const locations = {};

  for (const field of [
    "landmark",
    "city",
    "destination",
    "location",
    "country",
  ]) {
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

  const accessKey = process.env.UNSPLASH_ACCESS_KEY?.trim();
  if (!accessKey) {
    console.error("UNSPLASH_ACCESS_KEY is not configured.");
    return res.status(503).json({
      message: "Destination photo search is not configured.",
      image: null,
    });
  }

  const searchUrl = new URL(UNSPLASH_API_URL);
  searchUrl.searchParams.set("query", buildSearchQuery(locations));
  searchUrl.searchParams.set("orientation", "landscape");
  searchUrl.searchParams.set("per_page", "10");
  searchUrl.searchParams.set("order_by", "relevant");
  searchUrl.searchParams.set("content_filter", "high");

  try {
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
    const locationGroups = getLocationMatchGroups(locations);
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

          const score = getPhotoMatchScore(candidate, locationGroups);
          return score > bestMatch.score
            ? { photo: candidate, score }
            : bestMatch;
        },
        { photo: null, score: 0 }
      ).photo;

    const result = photo
      ? {
          image: photo.urls.regular,
          photographer: photo.user.name.trim(),
          photographerUrl: getReferralUrl(photo.user.links?.html),
          photoLink: getReferralUrl(photo.links.html),
        }
      : {
          image: null,
          reason: "no-location-match",
        };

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
