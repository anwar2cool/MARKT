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
    throw new Error(error.message || "Request failed.");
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

$("#accountButton").addEventListener("click", openAccount);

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

  $("#accountTitle").textContent =
    registering ? "Join MARKT." : "Welcome back.";

  $("#accountSubmit").textContent =
    registering ? "Create account" : "Sign in";

  $("#accountMessage").textContent = "";
}

$("#loginTab").addEventListener("click", () => setAccountMode("login"));
$("#registerTab").addEventListener("click", () => setAccountMode("register"));

// Supabase authentication
$("#accountForm").addEventListener("submit", async event => {
  event.preventDefault();

  const form = new FormData(event.currentTarget);
  const email = String(form.get("email")).trim();
  const password = String(form.get("password"));
  const username = String(form.get("username") || "").trim();

  const button = $("#accountSubmit");
  button.disabled = true;

  try {
    let result;

    if (accountMode === "register") {
      if (username.length < 3) {
        throw new Error("Username must be at least 3 characters.");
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

    if (result.error) throw result.error;

    if (accountMode === "register" && !result.data.session) {
      $("#accountMessage").textContent =
        "Check your email to confirm your account before signing in.";
      return;
    }

    currentUser = result.data.user;
    await refreshAccount();

    $("#accountSection").classList.add("hidden");
    event.currentTarget.reset();

    toast("Welcome to MARKT.");
  } catch (error) {
    $("#accountMessage").textContent =
      error.message || "Account request failed.";
  } finally {
    button.disabled = false;
  }
});

// Account display
function updateAccount() {
  $("#accountButton").textContent =
    currentUser?.username || currentUser?.email || "Sign in";

  $("#sellNotice").textContent = currentUser
    ? "Your listing will be checked before it becomes public."
    : "Sign in to create a listing.";

  $("#myListingsSection").classList.toggle("hidden", !currentUser);
}

async function refreshAccount() {
  const { data } = await supabase.auth.getSession();
  const session = data.session;

  if (!session) {
    currentUser = null;
    updateAccount();
    return;
  }

  try {
    const result = await api("me");
    currentUser = result.user;
  } catch {
    currentUser = null;
  }

  updateAccount();

  if (currentUser) {
    await loadMyListings();
  }
}

supabase.auth.onAuthStateChange(() => {
  setTimeout(refreshAccount, 0);
});

// Listings
function renderListings(items) {
  const grid = $("#listingGrid");
  grid.innerHTML = "";

  $("#emptyMessage").classList.toggle("hidden", items.length !== 0);

  items.forEach(item => {
    const card = document.createElement("article");
    card.className = "listing-card";

    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.title;
    image.loading = "lazy";

    const info = document.createElement("div");
    info.className = "listing-info";

    info.innerHTML = `
      <h3>${escapeHTML(item.title)}</h3>
      <p>${escapeHTML(item.description.slice(0, 110))}</p>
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
    result.sort((a, b) => a.price - b.price);
  }

  if (sort === "price-high") {
    result.sort((a, b) => b.price - a.price);
  }

  if (sort === "newest") {
    result.sort((a, b) => b.createdAt - a.createdAt);
  }

  renderListings(result);
}

async function loadListings() {
  try {
    const result = await api("listings");
    listings = result.listings || [];
    applyFilters();
  } catch {
    $("#listingGrid").innerHTML =
      "<p class='muted'>Listings could not load right now.</p>";
  }
}

$("#searchInput").addEventListener("input", applyFilters);
$("#sortSelect").addEventListener("change", applyFilters);

// Create listing
$("#listingForm").addEventListener("submit", async event => {
  event.preventDefault();

  if (!currentUser) {
    toast("Please sign in first.");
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
  try {
    const result = await api("my-listings");

    $("#myListings").innerHTML = (result.listings || []).map(item => `
      <div class="level-card">
        <strong>${escapeHTML(item.title)}</strong>
        <p>Status: ${escapeHTML(item.status)}</p>
        <p>$${Number(item.price).toFixed(2)}</p>
        <button
          class="button button-outline"
          data-delete="${item.id}"
        >Delete</button>
      </div>
    `).join("");
  } catch {
    $("#myListings").textContent =
      "Could not load your listings.";
  }
}

$("#myListings").addEventListener("click", async event => {
  const id = event.target.dataset.delete;

  if (!id) return;
  if (!confirm("Delete this listing?")) return;

  try {
    await api("delete-listing", { id });

    toast("Listing deleted.");

    await loadMyListings();
    await loadListings();
  } catch (error) {
    toast(error.message);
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
  toast("Signed out.");
});

// Start
setAccountMode("login");
refreshAccount();
loadListings();