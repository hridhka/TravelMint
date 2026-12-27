
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import api from "../api/api";
import Navbar from "../components/Navbar";
import AddExpenseModal from "../components/AddExpenseModal";
import { DEFAULT_TRIP_HERO_IMAGE } from "../utils/destinationImages";

import "./TripDetails.css";

const isUnsplashImageUrl = (value) => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" && url.hostname === "images.unsplash.com"
    );
  } catch {
    return false;
  }
};

const isUnsplashPageUrl = (value) => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["unsplash.com", "www.unsplash.com"].includes(url.hostname)
    );
  } catch {
    return false;
  }
};

function TripDetails() {
  const { id } = useParams();
  const [activeTab, setActiveTab] = useState("expenses");

  const [expenses, setExpenses] = useState([]);
  const [summary, setSummary] = useState(null);
  const [destinationPhoto, setDestinationPhoto] = useState(null);
  const [activeHeroImage, setActiveHeroImage] = useState("");
  const [incomingHeroImage, setIncomingHeroImage] = useState(null);
  const [heroImageFading, setHeroImageFading] = useState(false);
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState("all");

  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState("");

  const [openExpenseModal, setOpenExpenseModal] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editData, setEditData] = useState({
    amount: "",
    category: "",
    description: "",
    expense_date: "",
  });

  const [deleteId, setDeleteId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [actionError, setActionError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const destinationHeroImage =
    destinationPhoto?.image || DEFAULT_TRIP_HERO_IMAGE;

  useEffect(() => {
    let cancelled = false;
    let animationFrame;
    let transitionTimer;

    setIncomingHeroImage(null);
    setHeroImageFading(false);

    if (!destinationHeroImage) {
      setActiveHeroImage("");
      return undefined;
    }

    if (destinationHeroImage === activeHeroImage) return undefined;

    const showImage = (imageUrl) => {
      if (cancelled) return;

      setIncomingHeroImage(imageUrl);
      animationFrame = window.requestAnimationFrame(() => {
        if (!cancelled) setHeroImageFading(true);
      });
      transitionTimer = window.setTimeout(() => {
        if (cancelled) return;

        setActiveHeroImage(imageUrl);
        setIncomingHeroImage(null);
        setHeroImageFading(false);
      }, 450);
    };

    const image = new Image();
    image.onload = () => showImage(destinationHeroImage);
    image.onerror = () => {
      console.error("TRIP HERO IMAGE LOAD ERROR:", destinationHeroImage);
      setDestinationPhoto(null);
    };
    image.src = destinationHeroImage;

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(animationFrame);
      window.clearTimeout(transitionTimer);
    };
  }, [activeHeroImage, destinationHeroImage]);

  /* =========================================
     FORMATTERS
  ========================================= */

  const formatMoney = (value) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(Number(value) || 0);

  const formatDate = (dateStr) => {
    if (!dateStr) return "Date not set";

    const dateOnly = String(dateStr).split("T")[0];
    const parts = dateOnly.split("-");

    if (parts.length === 3) {
      const [year, month, day] = parts.map(Number);
      const parsed = new Date(year, month - 1, day);

      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
      }
    }

    const parsed = new Date(dateStr);

    return Number.isNaN(parsed.getTime())
      ? "Date not set"
      : parsed.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
  };

  /* =========================================
     FETCH TRIP DATA
  ========================================= */

  const fetchExpenses = useCallback(async () => {
    const res = await api.get(`/expenses/${id}`);
    setExpenses(Array.isArray(res.data) ? res.data : []);
  }, [id]);

  const fetchSummary = useCallback(async () => {
    const res = await api.get(`/trips/${id}/summary`);
    setSummary(res.data);
  }, [id]);

  const refreshTripData = useCallback(async () => {
    await Promise.all([fetchExpenses(), fetchSummary()]);
  }, [fetchExpenses, fetchSummary]);

  useEffect(() => {
    let active = true;

    const loadTrip = async () => {
      setLoading(true);
      setPageError("");

      try {
        const [expenseRes, summaryRes] = await Promise.all([
          api.get(`/expenses/${id}`),
          api.get(`/trips/${id}/summary`),
        ]);

        if (!active) return;

        setExpenses(
          Array.isArray(expenseRes.data) ? expenseRes.data : []
        );
        setSummary(summaryRes.data);
      } catch (err) {
        console.error("TRIP DETAILS LOAD ERROR:", err);

        if (active) {
          setPageError(
            "We couldn't load this trip. Check your connection and try again."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadTrip();

    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    if (!summary) return undefined;

    const controller = new AbortController();
    let active = true;
    setDestinationPhoto(null);

    api
      .get("/destinations/photo", {
        params: {
          landmark: summary.landmark || "",
          city: summary.city || "",
          destination:
            summary.destination ||
            summary.location ||
            (!summary.city && !summary.landmark ? summary.title : "") ||
            "",
          location: summary.location || "",
          country: summary.country || "",
        },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (!active) return;

        if (!data?.image) return;

        if (
          !isUnsplashImageUrl(data.image) ||
          typeof data.photographer !== "string" ||
          !data.photographer.trim() ||
          !isUnsplashPageUrl(data.photoLink)
        ) {
          console.error("UNEXPECTED DESTINATION PHOTO RESPONSE:", data);
          return;
        }

        setDestinationPhoto({
          image: data.image,
          photographer: data.photographer,
          photographerUrl: isUnsplashPageUrl(data.photographerUrl)
            ? data.photographerUrl
            : "",
          photoLink: data.photoLink,
        });
      })
      .catch((error) => {
        if (active && !controller.signal.aborted) {
          console.error("COULD NOT LOAD DESTINATION PHOTO:", error);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    summary?.landmark,
    summary?.city,
    summary?.destination,
    summary?.location,
    summary?.country,
    summary?.title,
  ]);

  /* =========================================
     ADD EXPENSE
  ========================================= */

  const resetExpenseForm = () => {
    setAmount("");
    setCategory("");
    setDescription("");
    setDate("");
  };

  const addExpense = async (event) => {
    event.preventDefault();
    setActionError("");

    if (
      !amount ||
      Number(amount) <= 0 ||
      !category.trim() ||
      !date
    ) {
      setActionError("Enter a valid amount, category, and date.");
      return false;
    }

    setSaving(true);

    try {
      await api.post("/expenses", {
        trip_id: id,
        amount: Number(amount),
        category: category.trim(),
        description: description.trim(),
        expense_date: date,
      });

      resetExpenseForm();
      await refreshTripData();
      setOpenExpenseModal(false);

      return true;
    } catch (err) {
      console.error("ADD EXPENSE ERROR:", err);

      setActionError(
        err.response?.data?.message ||
          "Couldn't add this expense. Please try again."
      );

      return false;
    } finally {
      setSaving(false);
    }
  };

  /* =========================================
     DELETE EXPENSE
  ========================================= */

  const deleteExpense = async (expenseId) => {
    setActionError("");
    setDeleting(true);

    try {
      await api.delete(`/expenses/${expenseId}`);

      setDeleteId(null);

      if (editingId === expenseId) {
        setEditingId(null);
      }

      await refreshTripData();
    } catch (err) {
      console.error("DELETE EXPENSE ERROR:", err);

      setActionError(
        err.response?.data?.message ||
          "Couldn't delete this expense. Please try again."
      );
    } finally {
      setDeleting(false);
    }
  };

  /* =========================================
     EDIT EXPENSE
  ========================================= */

  const startEdit = (expense) => {
    setEditingId(expense.id);
    setDeleteId(null);
    setActionError("");

    setEditData({
      amount: String(expense.amount ?? ""),
      category: expense.category ?? "",
      description: expense.description ?? "",
      expense_date: expense.expense_date?.split("T")[0] ?? "",
    });
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    setActionError("");

    if (
      !editData.amount ||
      Number(editData.amount) <= 0 ||
      !editData.category.trim() ||
      !editData.expense_date
    ) {
      setActionError("Enter a valid amount, category, and date.");
      return;
    }

    setSaving(true);

    try {
      await api.put(`/expenses/${editingId}`, {
        ...editData,
        amount: Number(editData.amount),
        category: editData.category.trim(),
        description: editData.description.trim(),
      });

      setEditingId(null);
      await refreshTripData();
    } catch (err) {
      console.error("EDIT EXPENSE ERROR:", err);

      setActionError(
        err.response?.data?.message ||
          "Couldn't save your changes. Please try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
    setActionError("");
  };

  /* =========================================
     SPENDING CALCULATIONS
  ========================================= */

  const spent = summary ? Number(summary.totalSpent) || 0 : 0;
  const budgetTotal = summary ? Number(summary.budget) || 0 : 0;
  const remaining = budgetTotal > 0 ? budgetTotal - spent : null;

  const percentUsed =
    budgetTotal > 0 ? (spent / budgetTotal) * 100 : 0;

  const overBudget = budgetTotal > 0 && spent > budgetTotal;

  const expenseCategories = useMemo(
    () =>
      [
        ...new Set(
          expenses.map((expense) => expense.category || "Other")
        ),
      ].sort(),
    [expenses]
  );

  const filteredExpenses = useMemo(() => {
    const search = expenseSearch.trim().toLowerCase();
    const filtered = expenses.filter((expense) => {
      const matchesSearch =
        !search ||
        String(expense.description || "").toLowerCase().includes(search) ||
        String(expense.category || "").toLowerCase().includes(search) ||
        String(expense.amount || "").includes(search);

      const matchesCategory =
        expenseCategoryFilter === "all" ||
        (expense.category || "Other") === expenseCategoryFilter;

      return matchesSearch && matchesCategory;
    });

    return filtered.sort((expenseA, expenseB) => {
      const dateA = String(expenseA.expense_date || "").split("T")[0];
      const dateB = String(expenseB.expense_date || "").split("T")[0];
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return String(expenseB.created_at || "").localeCompare(
        String(expenseA.created_at || "")
      );
    });
  }, [expenses, expenseSearch, expenseCategoryFilter]);

  const filteredExpenseTotal = filteredExpenses.reduce(
    (total, expense) => total + (Number(expense.amount) || 0),
    0
  );

  const tripDuration = (() => {
    if (!summary?.start_date || !summary?.end_date) return null;

    const start = new Date(
      `${String(summary.start_date).split("T")[0]}T00:00:00`
    );
    const end = new Date(
      `${String(summary.end_date).split("T")[0]}T00:00:00`
    );

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return null;
    }

    const duration = Math.round((end - start) / 86400000) + 1;
    return duration > 0 ? duration : null;
  })();

  const formatShortDate = (dateStr) => {
    if (!dateStr) return "—";

    const [year, month, day] = String(dateStr)
      .split("T")[0]
      .split("-")
      .map(Number);
    const parsed = new Date(year, month - 1, day);

    return Number.isNaN(parsed.getTime())
      ? "—"
      : parsed.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
        });
  };

  const categoryBreakdown = useMemo(() => {
    const totals = expenses.reduce((result, expense) => {
      const name = expense.category?.trim() || "Other";
      result[name] = (result[name] || 0) + (Number(expense.amount) || 0);
      return result;
    }, {});

    const total = Object.values(totals).reduce(
      (sum, value) => sum + value,
      0
    );

    return Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .map(([name, value], index) => ({
        name,
        value,
        percent: total > 0 ? (value / total) * 100 : 0,
        color: (() => {
          const normalizedName = name.toLowerCase();
          if (/accommod|hotel|stay|room/.test(normalizedName)) return "#788675";
          if (/shop/.test(normalizedName)) return "#a88f64";
          if (/food|dining|meal|cafe/.test(normalizedName)) return "#cdbb98";
          if (/other|phone/.test(normalizedName)) return "#49362e";
          return ["#788675", "#a79072", "#b0b8a4"][index % 3];
        })(),
      }));
  }, [expenses]);

  const categoryGrandTotal = categoryBreakdown.reduce(
    (total, item) => total + item.value,
    0
  );

  const averageExpense =
    expenses.length > 0 ? categoryGrandTotal / expenses.length : 0;

  const largestExpense = expenses.reduce(
    (largest, expense) =>
      Number(expense.amount) > Number(largest?.amount || 0)
        ? expense
        : largest,
    null
  );

  const budgetPercent = Math.min(
    Math.max(percentUsed, 0),
    100
  );

  const donutGradient =
    categoryBreakdown.length > 0
      ? `conic-gradient(${categoryBreakdown
          .reduce(
            (segments, item) => {
              const end = segments.previous + item.percent;
              segments.values.push(
                `${item.color} ${segments.previous}% ${end}%`
              );
              segments.previous = end;
              return segments;
            },
            { previous: 0, values: [] }
          )
          .values.join(", ")})`
      : "conic-gradient(#e5d8d0 0% 100%)";

  const selectWorkspace = (workspace) => setActiveTab(workspace);

  /* =========================================
     PAGE
  ========================================= */

  return (
    <>
      <Navbar />

      <main className="trip-container">
        {loading ? (
          <div className="trip-loading" role="status">
            <span className="loading-mark" />
            <p>Gathering your travel details…</p>
          </div>
        ) : pageError ? (
          <section className="trip-state">
            <span className="state-eyebrow">TRAVELMINT</span>
            <h1>One moment, traveller.</h1>
            <p>{pageError}</p>

            <button
              type="button"
              className="open-modal-btn"
              onClick={async () => {
                setLoading(true);
                setPageError("");

                try {
                  await refreshTripData();
                } catch (err) {
                  console.error(err);
                  setPageError(
                    "Still unable to load this trip. Please try again."
                  );
                } finally {
                  setLoading(false);
                }
              }}
            >
              Try again
            </button>
          </section>
        ) : (
          <div className="trip-reference-page">
            <header
              className={
                activeHeroImage
                  ? "trip-welcome-hero"
                  : "trip-welcome-hero trip-welcome-hero-no-photo"
              }
            >
              <div
                className="trip-hero-background"
                style={{
                  backgroundImage: activeHeroImage
                    ? `url("${activeHeroImage}")`
                    : "none",
                }}
                aria-hidden="true"
              />
              {incomingHeroImage && (
                <div
                  className={`trip-hero-background trip-hero-background-next ${
                    heroImageFading ? "is-visible" : ""
                  }`}
                  style={{ backgroundImage: `url("${incomingHeroImage}")` }}
                  aria-hidden="true"
                />
              )}

              <div className="trip-hero-top">
                <span className="trip-hero-brand">
                  <span className="trip-hero-brand-mark">✦</span>
                  YOUR TRAVEL SPACE
                </span>

                <nav className="trip-hero-nav" aria-label="Trip workspaces">
                  {[
                    { id: "expenses", label: "Expenses" },
                    { id: "itinerary", label: "Itinerary" },
                    { id: "notes", label: "Notes" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={activeTab === tab.id ? "active" : ""}
                      onClick={() => selectWorkspace(tab.id)}
                      aria-pressed={activeTab === tab.id}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
              </div>

              <div className="trip-hero-content">
                <div className="trip-hero-welcome">
                  <span className="trip-hero-eyebrow">
                    YOUR NEXT CHAPTER STARTS HERE
                  </span>

                  <h1>
                    Welcome to <em>{summary?.title || "your journey"}.</em>
                  </h1>

                  <p className="trip-hero-description">
                    Make every moment count. Keep your plans, spending
                    and memories together in one place.
                  </p>

                  <div className="trip-hero-dates">
                    <span>{formatDate(summary?.start_date)}</span>
                    <span aria-hidden="true">—</span>
                    <span>{formatDate(summary?.end_date)}</span>
                    <span className="trip-hero-duration">
                      {tripDuration || "—"} days
                    </span>
                  </div>

                  <div className="trip-hero-buttons">
                    <button
                      type="button"
                      className="trip-hero-primary"
                      onClick={() => {
                        setActionError("");
                        setOpenExpenseModal(true);
                      }}
                    >
                      ＋ Add expense
                    </button>

                    <button
                      type="button"
                      className="trip-hero-secondary"
                      onClick={() => selectWorkspace("itinerary")}
                    >
                      Explore itinerary <span aria-hidden="true">↗</span>
                    </button>
                  </div>
                </div>

                <div className="trip-hero-glass-card finance-card-content">
                  <span className="finance-eyebrow">YOUR TRIP FINANCES</span>

                  <h2>{summary?.title || "Your trip"}</h2>

                  <div className="finance-total">
                    <strong>{formatMoney(spent)}</strong>
                    <span>Total spending</span>
                  </div>

                  <div className="finance-budget">
                    <div className="finance-budget-total">
                      <span>Total trip budget</span>
                      <strong>{formatMoney(budgetTotal)}</strong>
                    </div>

                    <div
                      className="finance-progress"
                      role="progressbar"
                      aria-label="Trip budget used"
                      aria-valuemin="0"
                      aria-valuemax="100"
                      aria-valuenow={Math.round(budgetPercent)}
                    >
                      <div
                        className="finance-progress-fill"
                        style={{ width: `${budgetPercent}%` }}
                      />
                    </div>

                    <div className="finance-bottom">
                      <div>
                        <span>Budget used</span>
                        <strong>
                          {budgetTotal > 0
                            ? `${Math.round(percentUsed)}%`
                            : "—"}
                        </strong>
                      </div>

                      <div>
                        <span>{overBudget ? "Over budget by" : "Remaining"}</span>
                        <strong>
                          {remaining === null
                            ? "—"
                            : formatMoney(Math.abs(remaining))}
                        </strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="trip-hero-footer">
                <span>TRAVELMINT · TRAVEL WELL, SPEND THOUGHTFULLY.</span>
                <span className="trip-hero-footer-meta">
                  <span>{expenses.length} EXPENSES RECORDED</span>
                  {destinationPhoto && (
                    <span className="trip-hero-photo-credit">
                      Photo by{" "}
                      {destinationPhoto.photographerUrl ? (
                        <a
                          href={destinationPhoto.photographerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {destinationPhoto.photographer}
                        </a>
                      ) : (
                        destinationPhoto.photographer
                      )}{" "}
                      on{" "}
                      <a
                        href={destinationPhoto.photoLink}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Unsplash
                      </a>
                    </span>
                  )}
                </span>
              </div>
            </header>

            {/* ITINERARY SECTION */}
            {activeTab === "itinerary" && (
              <section
                className="journal-feature itinerary-feature"
                id="trip-panel-itinerary"
                aria-labelledby="itinerary-heading"
              >
                <div className="feature-heading">
                  <div>
                    <span className="section-eyebrow">THE DAYS AHEAD</span>
                    <h2 id="itinerary-heading">Your journey, day by day.</h2>
                    <p>A space for all the places waiting to be discovered.</p>
                  </div>
                  <span className="feature-index">01 / ITINERARY</span>
                </div>

                <div className="itinerary-empty-layout">
                  <div className="itinerary-empty-art">
                    <span className="itinerary-art-icon">✳</span>
                    <span className="itinerary-art-line" />
                    <span className="itinerary-art-caption">
                      THE ART OF EXPLORING
                    </span>
                  </div>

                  <div className="itinerary-empty-copy">
                    <span className="feature-small-label">YOUR NEXT CHAPTER</span>
                    <h3>Itinerary planning is not available yet.</h3>
                    <p>
                      There is no itinerary data or planning feature for this
                      trip yet. No activities have been added.
                    </p>
                    <span className="feature-coming-soon">
                      ITINERARY WORKSPACE · NOT AVAILABLE
                    </span>
                  </div>
                </div>
              </section>
            )}

            {/* NOTES SECTION */}
            {activeTab === "notes" && (
              <section
                className="journal-feature notes-feature"
                id="trip-panel-notes"
                aria-labelledby="notes-heading"
              >
                <div className="feature-heading">
                  <div>
                    <span className="section-eyebrow">YOUR TRAVEL JOURNAL</span>
                    <h2 id="notes-heading">Collect the little moments.</h2>
                    <p>Some memories deserve more than a photograph.</p>
                  </div>
                  <span className="feature-index">02 / JOURNAL</span>
                </div>

                <div className="notes-paper">
                  <div className="notes-paper-top">
                    <span>T · M</span>
                    <span>A PAGE FOR YOUR JOURNEY</span>
                  </div>

                  <div className="notes-paper-content">
                    <span className="notes-quote-mark">“</span>
                    <h3>Travel notes are not available yet.</h3>
                    <p>
                      Notes cannot be saved for this trip yet, so there is no
                      writing surface to store your memories.
                    </p>
                    <span className="notes-signature">
                      No notes have been added.
                    </span>
                    <span className="feature-coming-soon">
                      NOTES WORKSPACE · NOT AVAILABLE
                    </span>
                  </div>

                  <div className="notes-paper-footer">
                    <span>TRAVELMINT · TRAVEL JOURNAL</span>
                    <span>EST. FOR THE JOURNEY</span>
                  </div>
                </div>
              </section>
            )}

            {activeTab === "expenses" && (
              <section
                className="expenses-page-layout trip-expenses-layout"
                id="trip-panel-expenses"
                aria-labelledby="expenses-heading"
              >
                <div className="ledger-panel">
            {/* ACTION ERRORS */}

            {actionError &&
              !openExpenseModal &&
              editingId === null &&
              deleteId === null && (
              <div className="trip-action-error" role="alert">
                <span>{actionError}</span>

                <button
                  type="button"
                  onClick={() => setActionError("")}
                  aria-label="Dismiss message"
                >
                  ×
                </button>
              </div>
            )}

            {/* TRANSACTION LIST */}

            <section className="expenses-section">
              <div className="trip-expense-ledger-heading">
                <div>
                  <h2 id="expenses-heading">Recent transactions</h2>
                  <p>Your latest trip expenses</p>
                </div>

                <div className="trip-expense-filters">
                  <div className="expense-search">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="m16 16 4 4" />
                    </svg>
                    <input
                      type="search"
                      placeholder="Search expenses..."
                      value={expenseSearch}
                      onChange={(event) =>
                        setExpenseSearch(event.target.value)
                      }
                      aria-label="Search expenses"
                    />
                  </div>

                  <select
                    className="expense-filter"
                    value={expenseCategoryFilter}
                    onChange={(event) =>
                      setExpenseCategoryFilter(event.target.value)
                    }
                    aria-label="Filter by category"
                  >
                    <option value="all">All categories</option>
                    {expenseCategories.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="ledger-transactions">
                {expenses.length === 0 ? (
                  <div className="expense-empty">
                    <span className="empty-symbol" aria-hidden="true">
                      ＋
                    </span>
                    <h4>A fresh page.</h4>
                    <p>
                      Your trip has no expenses yet. Add your first one
                      to start tracking your travel budget.
                    </p>
                    <button
                      type="button"
                      className="empty-add-btn"
                      onClick={() => {
                        setActionError("");
                        setOpenExpenseModal(true);
                      }}
                    >
                      Add your first expense →
                    </button>
                  </div>
                ) : filteredExpenses.length === 0 ? (
                  <p className="expense-no-results">
                    No expenses match your search or selected category.
                  </p>
                ) : (
                  <div className="expense-activity-list">
                    {filteredExpenses.map((expense) => {
                      const expenseCategory = (
                        expense.category || "Other"
                      ).toLowerCase();

                      const expenseIcon = /shop/.test(expenseCategory)
                        ? "shopping"
                        : /transport|travel|fuel/.test(expenseCategory)
                          ? "transport"
                          : /food|dining|meal|cafe/.test(expenseCategory)
                            ? "food"
                            : "other";

                      return (
                        <div className="expense-activity-item" key={expense.id}>
                          <div className="expense-activity-row">
                            <div
                              className={`expense-activity-icon ${expenseIcon}`}
                            >
                              {expenseIcon === "shopping" && (
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <path d="M5 8h14l1 12H4L5 8Z" />
                                  <path d="M9 9V6a3 3 0 0 1 6 0v3" />
                                </svg>
                              )}

                              {expenseIcon === "transport" && (
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <path d="m5 11 2-5h10l2 5" />
                                  <path d="M4 11h16v8H4z" />
                                  <path d="M7 19v2m10-2v2M7 15h.01M17 15h.01" />
                                </svg>
                              )}

                              {expenseIcon === "food" && (
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <path d="M7 3v7m-3-7v4a3 3 0 0 0 6 0V3M7 10v11" />
                                  <path d="M17 3v18m0-18c-3 3-3 8 0 10" />
                                </svg>
                              )}

                              {expenseIcon === "other" && (
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <rect
                                    x="4"
                                    y="4"
                                    width="16"
                                    height="16"
                                    rx="3"
                                  />
                                  <path d="M8 9h8M8 13h8M8 17h5" />
                                </svg>
                              )}
                            </div>

                            <div className="expense-activity-description">
                              <strong>
                                {expense.description ||
                                  expense.category ||
                                  "Expense"}
                              </strong>
                              <span>{expense.category || "Other"}</span>
                            </div>

                            <time className="expense-activity-date">
                              {formatDate(expense.expense_date)}
                            </time>

                            <strong className="expense-activity-amount">
                              {formatMoney(expense.amount)}
                            </strong>

                            <details className="expense-action-menu">
                              <summary aria-label="Expense actions">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <circle cx="5" cy="12" r="1.5" />
                                  <circle cx="12" cy="12" r="1.5" />
                                  <circle cx="19" cy="12" r="1.5" />
                                </svg>
                              </summary>

                              <div className="expense-action-dropdown">
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    startEdit(expense);
                                    event.currentTarget
                                      .closest("details")
                                      ?.removeAttribute("open");
                                  }}
                                >
                                  <span>✎</span>
                                  Edit expense
                                </button>

                                <button
                                  type="button"
                                  className="expense-delete-option"
                                  onClick={(event) => {
                                    setDeleteId(expense.id);
                                    setActionError("");
                                    event.currentTarget
                                      .closest("details")
                                      ?.removeAttribute("open");
                                  }}
                                >
                                  <span>⌫</span>
                                  Delete expense
                                </button>
                              </div>
                            </details>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {editingId !== null && (
                  <div
                    className="expense-modal-overlay"
                    onMouseDown={(event) => {
                      if (event.target === event.currentTarget && !saving) {
                        cancelEdit();
                      }
                    }}
                  >
                    <form
                      className="expense-modal"
                      onSubmit={saveEdit}
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="edit-expense-title"
                    >
                      <div className="expense-modal-heading">
                        <div>
                          <span>YOUR TRAVEL JOURNAL</span>
                          <h2 id="edit-expense-title">Edit transaction</h2>
                          <p>Update the details of this expense.</p>
                        </div>

                        <button
                          type="button"
                          onClick={cancelEdit}
                          disabled={saving}
                          aria-label="Close"
                        >
                          ×
                        </button>
                      </div>

                      <div className="edit-grid">
                        <label>
                          <span>Amount (₹)</span>
                          <input
                            type="number"
                            min="1"
                            step="0.01"
                            required
                            value={editData.amount}
                            onChange={(event) =>
                              setEditData({
                                ...editData,
                                amount: event.target.value,
                              })
                            }
                          />
                        </label>

                        <label>
                          <span>Category</span>
                          <input
                            required
                            value={editData.category}
                            onChange={(event) =>
                              setEditData({
                                ...editData,
                                category: event.target.value,
                              })
                            }
                          />
                        </label>

                        <label className="edit-description">
                          <span>Description</span>
                          <input
                            value={editData.description}
                            onChange={(event) =>
                              setEditData({
                                ...editData,
                                description: event.target.value,
                              })
                            }
                          />
                        </label>

                        <label>
                          <span>Date</span>
                          <input
                            type="date"
                            required
                            value={editData.expense_date}
                            onChange={(event) =>
                              setEditData({
                                ...editData,
                                expense_date: event.target.value,
                              })
                            }
                          />
                        </label>
                      </div>

                      {actionError && (
                        <p className="expense-modal-error" role="alert">
                          {actionError}
                        </p>
                      )}

                      <div className="expense-modal-actions">
                        <button
                          type="button"
                          className="cancel-btn"
                          onClick={cancelEdit}
                          disabled={saving}
                        >
                          Cancel
                        </button>

                        <button
                          type="submit"
                          className="save-btn"
                          disabled={saving}
                        >
                          {saving ? "Saving..." : "Save changes"}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {deleteId !== null && (
                  <div
                    className="expense-modal-overlay"
                    onMouseDown={(event) => {
                      if (event.target === event.currentTarget && !deleting) {
                        setDeleteId(null);
                      }
                    }}
                  >
                    <div
                      className="expense-delete-modal"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="delete-expense-title"
                    >
                      <div className="expense-delete-icon">
                        <span aria-hidden="true">⌫</span>
                      </div>

                      <h2 id="delete-expense-title">Delete this expense?</h2>

                      <p>
                        This expense will be permanently removed from your
                        travel records. This action cannot be undone.
                      </p>

                      {actionError && (
                        <p className="expense-modal-error" role="alert">
                          {actionError}
                        </p>
                      )}

                      <div className="expense-modal-actions">
                        <button
                          type="button"
                          className="cancel-btn"
                          onClick={() => setDeleteId(null)}
                          disabled={deleting}
                        >
                          Keep expense
                        </button>

                        <button
                          type="button"
                          className="expense-delete-confirm-btn"
                          onClick={() => deleteExpense(deleteId)}
                          disabled={deleting}
                        >
                          {deleting ? "Deleting..." : "Delete expense"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {expenses.length > 0 && (
                  <div className="expense-activity-footer">
                    <span>
                      Showing {filteredExpenses.length} of {expenses.length}{" "}
                      expenses
                    </span>
                    <strong>
                      Total · {formatMoney(filteredExpenseTotal)}
                    </strong>
                  </div>
                )}
              </div>
            </section>
                </div>

                <section
                  className="category-insights-card"
                  aria-labelledby="category-insights-heading"
                >
                  <h2 id="category-insights-heading">Spending by category</h2>

                  <div className="category-insights-main">
                    <div
                      className="category-donut"
                      style={{ background: donutGradient }}
                      role="img"
                      aria-label="Expense distribution by category"
                    >
                      <div className="category-donut-center">
                        <strong>{categoryBreakdown.length}</strong>
                        <span>Categories</span>
                      </div>
                    </div>

                    <div className="category-insights-list">
                      {categoryBreakdown.length > 0 ? (
                        categoryBreakdown.map((item) => {
                          const share =
                            categoryGrandTotal > 0
                              ? (item.value / categoryGrandTotal) * 100
                              : 0;

                          return (
                            <div
                              className="category-insight-row"
                              key={item.name}
                            >
                              <div className="category-insight-heading">
                                <span className="category-insight-name">
                                  {item.name}
                                </span>

                                <span className="category-insight-values">
                                  <span>{Math.round(share)}%</span>
                                  <span>{formatMoney(item.value)}</span>
                                </span>
                              </div>

                              <div className="category-insight-track">
                                <div
                                  className="category-insight-fill"
                                  style={{
                                    width: `${share}%`,
                                    background: item.color,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <p className="trip-category-empty">
                          Category totals will appear when expenses are
                          recorded.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="category-insights-footer">
                    <div className="category-insight-stat">
                      <span>Average expense</span>
                      <strong>{formatMoney(averageExpense)}</strong>
                      <small>Per transaction</small>
                    </div>

                    <div className="category-insight-stat">
                      <span>Largest expense</span>
                      <strong>
                        {largestExpense
                          ? formatMoney(largestExpense.amount)
                          : formatMoney(0)}
                      </strong>
                      <small>
                        {largestExpense?.description ||
                          largestExpense?.category ||
                          "No expenses yet"}
                      </small>
                    </div>
                  </div>
                </section>
              </section>
            )}

            {/* FOOTER */}

            <footer className="trip-details-footer">
              <span>TRAVELMINT</span>
              <span>Travel well. Spend thoughtfully.</span>
            </footer>
            </div>
        )}
      </main>

      {/* ADD EXPENSE MODAL */}

      <AddExpenseModal
        isOpen={openExpenseModal}
        onClose={() => {
          if (!saving) {
            setOpenExpenseModal(false);
            setActionError("");
          }
        }}
        onSubmit={addExpense}
        amount={amount}
        setAmount={setAmount}
        category={category}
        setCategory={setCategory}
        description={description}
        setDescription={setDescription}
        date={date}
        setDate={setDate}
      />

      {openExpenseModal && actionError && (
        <div className="expense-modal-error" role="alert">
          {actionError}
        </div>
      )}
    </>
  );
}

export default TripDetails;
