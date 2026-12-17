
const $ = (selector) => document.querySelector(selector);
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

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#039;"
  })[char]);
}

$("#themeToggle").addEventListener("click", () => {
  document.body.classList.toggle("dark");
  localStorage.setItem("markt-theme",
    document.body.classList.contains("dark") ? "dark" : "light");
});
if (localStorage.getItem("markt-theme") === "dark") {
  document.body.classList.add("dark");
}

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
  $("#accountTitle").textContent = registering ? "Join MARKT." : "Welcome back.";
  $("#accountSubmit").textContent = registering ? "Create account" : "Sign in";
  $("#accountMessage").textContent = "";
}
$("#loginTab").addEventListener("click", () => setAccountMode("login"));
$("#registerTab").addEventListener("click", () => setAccountMode("register"));

$("#accountForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = {
    email: form.get("email"),
    password: form.get("password"),
    username: form.get("username")
  };
  try {
    const result = await api(accountMode === "register" ? "/api/register" : "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    currentUser = result.user;
    updateAccount();
    $("#accountSection").classList.add("hidden");
    event.currentTarget.reset();
    toast("Welcome to MARKT.");
  } catch (error) {
    $("#accountMessage").textContent = error.message;
  }
});

function updateAccount() {
  $("#accountButton").textContent = currentUser
    ? currentUser.username : "Sign in";
  $("#sellNotice").textContent = currentUser
    ? "Your listing will be checked before it becomes public."
    : "Sign in to create a listing.";
  $("#myListingsSection").classList.toggle("hidden", !currentUser);
  if (currentUser) loadMyListings();
}

async function loadUser() {
  try {
    const result = await api("/api/me");
    currentUser = result.user;
    updateAccount();
  } catch {
    currentUser = null;
  }
}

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
  if (sort === "price-low") result.sort((a, b) => a.price - b.price);
  if (sort === "price-high") result.sort((a, b) => b.price - a.price);
  if (sort === "newest") result.sort((a, b) => b.createdAt - a.createdAt);
  renderListings(result);
}

async function loadListings() {
  try {
    const result = await api("/api/listings");
    listings = result.listings;
    applyFilters();
  } catch {
    $("#listingGrid").innerHTML = "<p class='muted'>Listings could not load right now.</p>";
  }
}
$("#searchInput").addEventListener("input", applyFilters);
$("#sortSelect").addEventListener("change", applyFilters);

$("#listingForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser) {
    toast("Please sign in first.");
    openAccount();
    return;
  }
  const button = event.currentTarget.querySelector("button[type=submit]");
  button.disabled = true;
  button.textContent = "Submitting...";
  try {
    const response = await fetch("/api/listings", {
      method: "POST",
      body: new FormData(event.currentTarget),
      credentials: "same-origin"
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not submit listing");
    event.currentTarget.reset();
    toast("Submitted. Your listing is awaiting review.");
    loadMyListings();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "Submit listing for review";
  }
});

async function loadMyListings() {
  try {
    const result = await api("/api/my-listings");
    $("#myListings").innerHTML = result.listings.map(item => `
      <div class="level-card">
        <strong>${escapeHTML(item.title)}</strong>
        <p>Status: ${escapeHTML(item.status)}</p>
        <p>$${Number(item.price).toFixed(2)}</p>
        <button class="button button-outline" data-delete="${item.id}">Delete</button>
      </div>
    `).join("");
  } catch {
    $("#myListings").textContent = "Could not load your listings.";
  }
}

$("#myListings").addEventListener("click", async event => {
  const id = event.target.dataset.delete;
  if (!id) return;
  if (!confirm("Delete this listing?")) return;
  try {
    await api(`/api/listings/${id}`, { method: "DELETE" });
    toast("Listing deleted.");
    loadMyListings();
    loadListings();
  } catch (error) {
    toast(error.message);
  }
});

$("#logoutButton").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    currentUser = null;
    updateAccount();
    toast("Signed out.");
  } catch (error) {
    toast(error.message);
  }
});

loadUser();
loadListings();
