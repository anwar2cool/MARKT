
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const OpenAI = require("openai");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA = path.join(ROOT, "data");
const UPLOADS = path.join(PUBLIC, "uploads");

for (const dir of [DATA, UPLOADS]) {
  fs.mkdirSync(dir, { recursive: true });
}

if (!process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32) {
  throw new Error("Set a SESSION_SECRET with at least 32 characters.");
}

const db = new Database(path.join(DATA, "markt.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  sales INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  price REAL NOT NULL,
  image_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  moderation_note TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS listings_status_idx
ON listings(status);

CREATE INDEX IF NOT EXISTS listings_user_idx
ON listings(user_id);
`);

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false }));

app.use(session({
  store: new SQLiteStore({
    db: "sessions.sqlite",
    dir: DATA
  }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  name: "markt.sid",
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

app.use(express.static(PUBLIC));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, file, cb) => {
      const ext = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp"
      }[file.mimetype];
      cb(null, crypto.randomUUID() + ext);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    cb(allowed.includes(file.mimetype)
      ? null : new Error("Use a JPG, PNG or WebP image."),
      allowed.includes(file.mimetype));
  }
});

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    sales: user.sales,
    level: sellerLevel(user.sales)
  };
}

function sellerLevel(sales) {
  if (sales >= 100) return "Elite";
  if (sales >= 25) return "Trusted";
  if (sales >= 5) return "Established";
  return "Starter";
}

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({ error: "Please sign in first." });
  }
  next();
}

function getUser(req) {
  return db.prepare("SELECT * FROM users WHERE id = ?")
    .get(req.session.userId);
}

function requireAdmin(req, res, next) {
  const user = getUser(req);
  const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();

  if (!user || !adminEmail || user.email.toLowerCase() !== adminEmail) {
    return res.status(403).json({ error: "Admin access required." });
  }
  next();
}

function safeListing(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    price: row.price,
    imageUrl: row.image_url,
    status: row.status,
    createdAt: row.created_at,
    sellerName: row.username || "MARKT seller"
  };
}

function deleteImage(url) {
  if (!url || !url.startsWith("/uploads/")) return;
  const filename = path.basename(url);
  const fullPath = path.join(UPLOADS, filename);
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
}

async function screenListing(title, description, imagePath) {
  if (!openai) {
    return {
      status: "pending",
      note: "AI screening is not configured. Human review required."
    };
  }

  try {
    const input = [
      {
        type: "text",
        text: `Marketplace listing title: ${title}\nDescription: ${description}`
      }
    ];

    if (imagePath) {
      const ext = path.extname(imagePath).toLowerCase();
      const mime = ext === ".png" ? "image/png"
        : ext === ".webp" ? "image/webp" : "image/jpeg";
      const data = fs.readFileSync(imagePath).toString("base64");
      input.push({
        type: "image_url",
        image_url: {
          url: `data:${mime};base64,${data}`
        }
      });
    }

    const result = await openai.moderations.create({
      model: "omni-moderation-latest",
      input
    });

    const flagged = result.results?.some(item => item.flagged);

    if (flagged) {
      return {
        status: "review",
        note: "Automated screening flagged this listing for human review."
      };
    }

    return {
      status: "pending",
      note: "Screening completed. Human approval still required."
    };
  } catch (error) {
    console.error("Moderation error:", error.message);
    return {
      status: "pending",
      note: "Screening could not complete. Human review required."
    };
  }
}

// Public account status
app.get("/api/me", (req, res) => {
  const user = getUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

// Create account
app.post("/api/register", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const username = String(req.body.username || "").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email." });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ error: "Password must be 8 to 72 characters." });
  }
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({ error: "Username must be 3 to 24 letters, numbers or underscores." });
  }

  try {
    const hash = await bcrypt.hash(password, 12);
    const result = db.prepare(`
      INSERT INTO users (username, email, password, created_at)
      VALUES (?, ?, ?, ?)
    `).run(username, email, hash, Date.now());

    req.session.userId = Number(result.lastInsertRowid);
    const user = getUser(req);
    res.status(201).json({ user: publicUser(user) });
  } catch {
    res.status(409).json({ error: "That email may already be registered." });
  }
});

// Sign in
app.post("/api/login", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }

  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

// Sign out
app.post("/api/logout", requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("markt.sid");
    res.json({ success: true });
  });
});

// Public approved listings
app.get("/api/listings", (req, res) => {
  const rows = db.prepare(`
    SELECT listings.*, users.username
    FROM listings
    JOIN users ON users.id = listings.user_id
    WHERE listings.status = 'approved'
    ORDER BY listings.created_at DESC
    LIMIT 100
  `).all();

  res.json({ listings: rows.map(safeListing) });
});

// Create listing
app.post("/api/listings", requireAuth, upload.single("image"), async (req, res) => {
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const price = Number(req.body.price);

  if (!title || title.length > 90 ||
      !description || description.length > 2000 ||
      !Number.isFinite(price) || price < 0.50 || price > 100000 ||
      !req.file) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: "Check all fields and upload a valid image." });
  }

  const moderation = await screenListing(title, description, req.file.path);
  const imageUrl = "/uploads/" + path.basename(req.file.path);

  const result = db.prepare(`
    INSERT INTO listings
    (user_id, title, description, price, image_url, status, moderation_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.session.userId,
    title,
    description,
    price,
    imageUrl,
    moderation.status,
    moderation.note,
    Date.now()
  );

  res.status(201).json({
    success: true,
    id: Number(result.lastInsertRowid),
    status: moderation.status,
    message: "Your listing has been submitted for review."
  });
});

// Seller's listings
app.get("/api/my-listings", requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM listings
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(req.session.userId);

  res.json({
    listings: rows.map(row => ({
      ...safeListing(row),
      moderationNote: row.moderation_note
    }))
  });
});

// Delete own listing
app.delete("/api/listings/:id", requireAuth, (req, res) => {
  const row = db.prepare(`
    SELECT * FROM listings WHERE id = ? AND user_id = ?
  `).get(Number(req.params.id), req.session.userId);

  if (!row) return res.status(404).json({ error: "Listing not found." });

  db.prepare("DELETE FROM listings WHERE id = ?").run(row.id);
  deleteImage(row.image_url);
  res.json({ success: true });
});

// Admin review queue
app.get("/api/admin/review", requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT listings.*, users.username
    FROM listings
    JOIN users ON users.id = listings.user_id
    WHERE listings.status IN ('pending', 'review')
    ORDER BY listings.created_at ASC
  `).all();

  res.json({ listings: rows.map(row => ({
    ...safeListing(row),
    moderationNote: row.moderation_note
  })) });
});

// Admin approves or rejects a listing
app.post("/api/admin/review/:id", requireAuth, requireAdmin, (req, res) => {
  const action = req.body.action;
  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ error: "Choose approve or reject." });
  }

  const listing = db.prepare("SELECT * FROM listings WHERE id = ?")
    .get(Number(req.params.id));
  if (!listing) return res.status(404).json({ error: "Listing not found." });

  const status = action === "approve" ? "approved" : "rejected";
  db.prepare("UPDATE listings SET status = ? WHERE id = ?")
    .run(status, listing.id);

  if (status === "rejected") deleteImage(listing.image_url);

  res.json({ success: true, status });
});

// Seller level information
app.get("/api/levels", (req, res) => {
  const user = req.session.userId ? getUser(req) : null;
  res.json({
    levels: [
      { name: "Starter", salesRequired: 0 },
      { name: "Established", salesRequired: 5 },
      { name: "Trusted", salesRequired: 25 },
      { name: "Elite", salesRequired: 100 }
    ],
    current: user ? sellerLevel(user.sales) : null,
    sales: user ? user.sales : null
  });
});

// Payments are deliberately not active in this starter build.
app.post("/api/checkout", requireAuth, (req, res) => {
  res.status(501).json({
    error: "Checkout is not configured yet. No payment has been taken."
  });
});

// Safe default for unsupported API routes
app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found." });
});

// Serve the public website
app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC, "index.html"));
});

// Upload and server errors
app.use((err, req, res, next) => {
  console.error(err.message);
  if (res.headersSent) return next(err);
  res.status(400).json({
    error: err.message || "The request could not be completed."
  });
});

app.listen(PORT, () => {
  console.log(`MARKT running on port ${PORT}`);
});
