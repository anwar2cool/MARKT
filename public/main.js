
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://jfgtfrarlbvopmqomlrq.supabase.co";
const SUPABASE_KEY = "sb_publishable_zBCb1ErtFz8Vaw5JxLWSPQ_rPJgwBOF";

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = selector => document.querySelector(selector);

let currentUser = null;
let listings = [];
let accountMode = "login";

$("#year").textContent = new Date().getFullYear();

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3000);
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

async function api(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke("markt-api", {
    body: { action, ...payload }
  });

  if (error) {
    throw new Error(error.message || "The server could not be reached.");
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  return data;
}

// Theme
$("#themeToggle").addEventListener("click", () => {
  document.body.classList.toggle("dark");

  localStorage.setItem(
    "markt-theme",
    document.body.classList.contains("dark") ? "dark" : "light"
  );
});

if (localStorage.getItem("markt-theme") === "dark") {
  document.body.classList.add("dark");
}

// Account panel
function openAccount() {
  $("#accountSection").classList.remove("hidden");
  $("#accountSection").scrollIntoView({ behavior: "smooth" });
}

$("#accountButton").addEventListener("click", () => {
  if (currentUser) {
    $("#myListingsSection").scrollIntoView({ behavior: "smooth" });
  } else {
    openAccount();
  }
});

$("#closeAccount").addEventListener("click", () => {
  $("#accountSection").classList.add("hidden");
});

function setAccountMode(mode) {
  accountMode = mode;

  const registering = mode === "register";

  $("#loginTab").classList.toggle("active", !registering);
  $("#registerTab").classList.toggle("active", registering);
  $("#usernameLabel").classList.toggle("hidden", !registering);
  $("#usernameLabel input").required = registering;

  $("#accountForm [name=password]").autocomplete =
    registering ? "new-password" : "current-password";

  $("#accountTitle").textContent =
    registering ? "Join MARKT." : "Welcome back.";

  $("#accountSubmit").textContent =
    registering ? "Create account" : "Sign in";

  $("#accountMessage").textContent = "";
}

$("#loginTab").addEventListener("click", () => setAccountMode("login"));
$("#registerTab").addEventListener("click", () => setAccountMode("register"));

// Account display
function updateAccount() {
  const username =
    currentUser?.user_metadata?.username ||
    currentUser?.email ||
    "Sign in";

  $("#accountButton").textContent = username;

  $("#sellNotice").textContent = currentUser
    ? "Your listing will be checked before it becomes public."
    : "Sign in to create a listing.";

  $("#myListingsSection").classList.toggle("hidden", !currentUser);
}

// Load account from the actual Supabase session
async function refreshAccount() {
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    currentUser = null;
    updateAccount();
    toast(`Could not check your sign-in status: ${error.message}`);
    return;
  }

  currentUser = data.session?.user || null;
  updateAccount();

  if (currentUser) {
    await loadMyListings();
  } else {
    $("#myListings").innerHTML = "";
  }
}

// Listen for sign-in, sign-out and session changes
supabase.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user || null;
  updateAccount();

  if (currentUser) {
    setTimeout(() => loadMyListings(), 0);
  } else {
    $("#myListings").innerHTML = "";
  }
});

// Create account or sign in
$("#accountForm").addEventListener("submit", async event => {
  event.preventDefault();

  const form = new FormData(event.currentTarget);
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const username = String(form.get("username") || "").trim();

  const button = $("#accountSubmit");
  const message = $("#accountMessage");

  button.disabled = true;
  message.textContent = "";

  try {
    let result;

    if (accountMode === "register") {
      if (username.length < 3 || username.length > 24) {
        throw new Error("Username must be between 3 and 24 characters.");
      }

      if (!/^[A-Za-z0-9_]+$/.test(username)) {
        throw new Error("Username can only use letters, numbers and underscores.");
      }

      result = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username }
        }
      });
    } else {
      result = await supabase.auth.signInWithPassword({
        email,
        password
      });
    }

    if (result.error) {
      throw result.error;
    }

    if (accountMode === "register" && !result.data.session) {
      message.textContent =
        "Your account request was received. Check your email for a confirmation link before signing in.";
      return;
    }

    if (!result.data.user) {
      throw new Error("Supabase did not return an account. Please try again.");
    }

    currentUser = result.data.user;
    updateAccount();

    $("#accountSection").classList.add("hidden");
    event.currentTarget.reset();

    await loadMyListings();

    toast(accountMode === "register"
      ? "Your MARKT account was created."
      : "You are signed in."
    );
  } catch (error) {
    message.textContent = error.message || "Account request failed.";
  } finally {
    button.disabled = false;
  }
});

async function signInWithProvider(provider) {
  const message = $("#accountMessage");
  const providerButtons = [
    $("#googleSignIn"),
    $("#appleSignIn")
  ];

  providerButtons.forEach(item => {
    item.disabled = true;
  });
  message.textContent = "";

  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/`
      }
    });

    if (error) throw error;
    if (!data?.url) {
      throw new Error("The sign-in provider did not return a redirect URL.");
    }
  } catch (error) {
    message.textContent = error.message || `${provider} sign-in failed.`;
    providerButtons.forEach(item => {
      item.disabled = false;
    });
  }
}

$("#googleSignIn").addEventListener("click", () => {
  signInWithProvider("google");
});

$("#appleSignIn").addEventListener("click", () => {
  signInWithProvider("apple");
});

// Listings display
function renderListings(items) {
  const grid = $("#listingGrid");
  grid.innerHTML = "";

  $("#emptyMessage").classList.toggle("hidden", items.length !== 0);

  items.forEach(item => {
    const card = document.createElement("article");
    card.className = "listing-card";

    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.title || "Marketplace item";
    image.loading = "lazy";

    const info = document.createElement("div");
    info.className = "listing-info";

    info.innerHTML = `
      <h3>${escapeHTML(item.title)}</h3>
      <p>${escapeHTML(String(item.description || "").slice(0, 110))}</p>
      <div class="price">$${Number(item.price).toFixed(2)}</div>
      <p>Seller: ${escapeHTML(item.sellerName)}</p>
    `;

    card.append(image, info);
    grid.append(card);
  });
}

function applyFilters() {
  const term = $("#searchInput").value.trim().toLowerCase();
  const sort = $("#sortSelect").value;

  let result = listings.filter(item =>
    `${item.title} ${item.description}`.toLowerCase().includes(term)
  );

  if (sort === "price-low") {
    result.sort((a, b) => Number(a.price) - Number(b.price));
  }

  if (sort === "price-high") {
    result.sort((a, b) => Number(b.price) - Number(a.price));
  }

  if (sort === "newest") {
    result.sort((a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  renderListings(result);
}

async function loadListings() {
  try {
    const result = await api("listings");
    listings = result.listings || [];
    applyFilters();
  } catch (error) {
    $("#listingGrid").innerHTML =
      `<p class="muted">${escapeHTML(error.message)}</p>`;
  }
}

$("#searchInput").addEventListener("input", applyFilters);
$("#sortSelect").addEventListener("change", applyFilters);

// Create listing
$("#listingForm").addEventListener("submit", async event => {
  event.preventDefault();

  const { data, error } = await supabase.auth.getSession();
  if (error) {
    toast(`Could not verify your sign-in: ${error.message}`);
    return;
  }

  currentUser = data.session?.user || null;
  updateAccount();

  if (!currentUser) {
    toast("Please sign in before creating a listing.");
    openAccount();
    return;
  }

  const form = new FormData(event.currentTarget);
  const file = form.get("image");

  if (!(file instanceof File) || !file.size) {
    toast("Choose a product photo.");
    return;
  }

  if (file.size > 5 * 1024 * 1024) {
    toast("Image must be 5 MB or smaller.");
    return;
  }

  const button = event.currentTarget.querySelector(
    "button[type=submit]"
  );

  button.disabled = true;
  button.textContent = "Submitting...";

  try {
    const imageData = await new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image."));

      reader.readAsDataURL(file);
    });

    await api("create-listing", {
      title: form.get("title"),
      description: form.get("description"),
      price: form.get("price"),
      imageData
    });

    event.currentTarget.reset();

    toast("Submitted. Your listing is awaiting review.");

    await loadMyListings();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Submit listing for review";
  }
});

// My listings
async function loadMyListings() {
  if (!currentUser) return;

  try {
    const result = await api("my-listings");

    $("#myListings").innerHTML = (result.listings || []).map(item => `
      <div class="level-card">
        <strong>${escapeHTML(item.title)}</strong>
        <p>Status: ${escapeHTML(item.status)}</p>
        <p>$${Number(item.price).toFixed(2)}</p>
        <button
          class="button button-outline"
          type="button"
          data-delete="${escapeHTML(item.id)}"
        >Delete</button>
      </div>
    `).join("");
  } catch (error) {
    $("#myListings").textContent = error.message;
  }
}

// Delete listing
$("#myListings").addEventListener("click", async event => {
  const button = event.target.closest("[data-delete]");
  if (!button) return;

  const id = button.dataset.delete;

  if (!confirm("Delete this listing?")) return;

  button.disabled = true;

  try {
    await api("delete-listing", { id });

    toast("Listing deleted.");

    await loadMyListings();
    await loadListings();
  } catch (error) {
    toast(error.message);
    button.disabled = false;
  }
});

// Sign out
$("#logoutButton").addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();

  if (error) {
    toast(error.message);
    return;
  }

  currentUser = null;
  updateAccount();

  $("#myListings").innerHTML = "";

  toast("Signed out.");
});

// Start
setAccountMode("login");
refreshAccount();
loadListings();
