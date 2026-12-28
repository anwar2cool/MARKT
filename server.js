
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const bcrypt = require("bcryptjs");
const multer = require("multer");
const OpenAI = require("openai");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const db = require("./database");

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
  throw new Error("Set SESSION_SECRET to at least 32 characters.");
}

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

      if (!ext) return cb(new Error("Unsupported image."));
      cb(null, crypto.randomUUID() + ext);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    cb(
      allowed.includes(file.mimetype)
        ? null
        : new Error("Use a JPG, PNG or WebP image."),
      allowed.includes(file.mimetype)
    );
  }
});

function sellerLevel(sales) {
  if (sales >= 100) return "Elite";
  if (sales >= 25) return "Trusted";
  if (sales >= 5) return "Established";
  return "Starter";
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    sales: user.sales,
    level: sellerLevel(user.sales)
  };
}

function getUser(req) {
  return db.prepare("SELECT * FROM users WHERE id = ?")
    .get(req.session.userId);
}

function requireAuth(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      error: "Please sign in first."
    });
  }
  next();
}

function requireAdmin(req, res, next) {
  const user = getUser(req);
  const adminEmail = (process.env.ADMIN_EMAIL || "").toLowerCase();

  if (!user || !adminEmail ||
      user.email.toLowerCase() !== adminEmail) {
    return res.status(403).json({
      error: "Admin access required."
    });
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

  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

async function screenListing(title, description, imagePath) {
  if (!openai) {
    return {
      status: "pending",
      note: "AI screening is not configured. Human review required."
    };
  }

  try {
    const ext = path.extname(imagePath).toLowerCase();
    const mime = ext === ".png" ? "image/png"
      : ext === ".webp" ? "image/webp"
      : "image/jpeg";

    const imageData = fs.readFileSync(imagePath).toString("base64");

    const result = await openai.moderations.create({
      model: "omni-moderation-latest",
      input: [{
        type: "text",
        text: `Marketplace listing title: ${title}\nDescription: ${description}`
      }, {
        type: "image_url",
        image_url: {
          url: `data:${mime};base64,${imageData}`
        }
      }]
    });

    const flagged = result.results?.some(item => item.flagged);

    return flagged
      ? {
          status: "review",
          note: "Automated screening flagged this listing for human review."
        }
      : {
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

// ACCOUNT STATUS
app.get("/api/me", (req, res) => {
  const user = getUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

// REGISTER
app.post("/api/register", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const username = String(req.body.username || "").trim();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254) {
    return res.status(400).json({ error: "Enter a valid email." });
  }

  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({
      error: "Password must be 8 to 72 characters."
    });
  }

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return res.status(400).json({
      error: "Username must be 3 to 24 letters, numbers or underscores."
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const result = db.prepare(`
      INSERT INTO users (username, email, password, created_at)
      VALUES (?, ?, ?, ?)
    `).run(username, email, hash, Date.now());

    req.session.userId = Number(result.lastInsertRowid);

    res.status(201).json({
      user: publicUser(getUser(req))
    });
  } catch {
    res.status(409).json({
      error: "That email may already be registered."
    });
  }
});

// LOGIN
app.post("/api/login", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  const user = db.prepare(
    "SELECT * FROM users WHERE email = ?"
  ).get(email);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({
      error: "Email or password is incorrect."
    });
  }

  req.session.userId = user.id;
  res.json({ user: publicUser(user) });
});

// LOGOUT
app.post("/api/logout", requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("markt.sid");
    res.json({ success: true });
  });
});

// PUBLIC APPROVED LISTINGS
app.get("/api/listings", (req, res) => {
  const rows = db.prepare(`
    SELECT listings.*, users.username
    FROM listings
    JOIN users ON users.id = listings.user_id
    WHERE listings.status = 'approved'
    ORDER BY listings.created_at DESC
    LIMIT 100
  `).all();

  res.json({
    listings: rows.map(safeListing)
  });
});

// CREATE LISTING
app.post(
  "/api/listings",
  requireAuth,
  upload.single("image"),
  async (req, res) => {
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const price = Number(req.body.price);

    if (!title || title.length > 90 ||
        !description || description.length > 2000 ||
        !Number.isFinite(price) ||
        price < 0.50 || price > 100000 ||
        !req.file) {
      if (req.file) fs.unlinkSync(req.file.path);

      return res.status(400).json({
        error: "Check all fields and upload a valid image."
      });
    }

    const moderation = await screenListing(
      title,
      description,
      req.file.path
    );

    const imageUrl = "/uploads/" + path.basename(req.file.path);

    const result = db.prepare(`
      INSERT INTO listings
      (user_id, title, description, price, image_url,
       status, moderation_note, created_at)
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
  }
);

// SELLER LISTINGS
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

// DELETE OWN LISTING
app.delete("/api/listings/:id", requireAuth, (req, res) => {
  const row = db.prepare(`
    SELECT * FROM listings
    WHERE id = ? AND user_id = ?
  `).get(Number(req.params.id), req.session.userId);

  if (!row) {
    return res.status(404).json({ error: "Listing not found." });
  }

  const hasAuction = db.prepare(`
    SELECT id FROM auctions
    WHERE listing_id = ? AND status = 'active'
  `).get(row.id);

  if (hasAuction) {
    return res.status(400).json({
      error: "End or cancel the active auction first."
    });
  }

  db.prepare("DELETE FROM listings WHERE id = ?").run(row.id);
  deleteImage(row.image_url);

  res.json({ success: true });
});

// ADMIN REVIEW QUEUE
app.get(
  "/api/admin/review",
  requireAuth,
  requireAdmin,
  (req, res) => {
    const rows = db.prepare(`
      SELECT listings.*, users.username
      FROM listings
      JOIN users ON users.id = listings.user_id
      WHERE listings.status IN ('pending', 'review')
      ORDER BY listings.created_at ASC
    `).all();

    res.json({
      listings: rows.map(row => ({
        ...safeListing(row),
        moderationNote: row.moderation_note
      }))
    });
  }
);

// ADMIN APPROVE OR REJECT
app.post(
  "/api/admin/review/:id",
  requireAuth,
  requireAdmin,
  (req, res) => {
    const action = req.body.action;

    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({
        error: "Choose approve or reject."
      });
    }

    const listing = db.prepare(
      "SELECT * FROM listings WHERE id = ?"
    ).get(Number(req.params.id));

    if (!listing) {
      return res.status(404).json({
        error: "Listing not found."
      });
    }

    const status = action === "approve"
      ? "approved"
      : "rejected";

    db.prepare(
      "UPDATE listings SET status = ? WHERE id = ?"
    ).run(status, listing.id);

    if (status === "rejected") {
      deleteImage(listing.image_url);
    }

    res.json({ success: true, status });
  }
);

// SELLER LEVELS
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

// AUCTION AND MESSAGING MODULES
const {
  createAuction,
  placeBid,
  finishAuctions,
  getAuction
} = require("./auction-rules");

const {
  getOrCreateConversation,
  sendMessage,
  getMessages,
  getInbox,
  markRead
} = require("./messaging");

const bidLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

// PUBLIC AUCTION LIST
app.get("/api/auctions", (req, res) => {
  try {
    finishAuctions();

    const rows = db.prepare(`
      SELECT auctions.id
      FROM auctions
      JOIN listings ON listings.id = auctions.listing_id
      WHERE auctions.status = 'active'
        AND listings.status = 'approved'
      ORDER BY auctions.ends_at ASC
    `).all();

    res.json({
      auctions: rows.map(row => {
        const auction = getAuction(row.id);
        return {
          ...auction,
          image: auction.imageUrl
        };
      })
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Could not load auctions." });
  }
});

// SINGLE AUCTION
app.get("/api/auctions/:id", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: "Invalid auction." });
  }

  const auction = getAuction(id);

  if (!auction) {
    return res.status(404).json({ error: "Auction not found." });
  }

  res.json({ auction });
});

// CREATE AUCTION
app.post("/api/auctions", requireAuth, (req, res) => {
  try {
    const listingId = Number(req.body.listingId);
    const startingBid = Number(req.body.startingBid);

    const reservePrice =
      req.body.reservePrice === "" ||
      req.body.reservePrice === null ||
      req.body.reservePrice === undefined
        ? null
        : Number(req.body.reservePrice);

    const durationHours = Number(req.body.durationHours);

    if (!Number.isInteger(listingId) || listingId < 1) {
      return res.status(400).json({ error: "Invalid listing." });
    }

    const auctionId = createAuction({
      listingId,
      startingBid,
      reservePrice,
      durationHours,
      sellerId: req.session.userId
    });

    res.status(201).json({
      success: true,
      auctionId
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// BID HISTORY
app.get("/api/auctions/:id/bids", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || !getAuction(id)) {
    return res.status(404).json({ error: "Auction not found." });
  }

  const bids = db.prepare(`
    SELECT amount, created_at
    FROM bids
    WHERE auction_id = ?
    ORDER BY amount DESC, created_at ASC
    LIMIT 100
  `).all(id);

  res.json({
    bids: bids.map((bid, index) => ({
      bidNumber: index + 1,
      amount: bid.amount,
      createdAt: bid.created_at
    }))
  });
});

// PLACE BID
app.post(
  "/api/auctions/:id/bids",
  requireAuth,
  bidLimiter,
  (req, res) => {
    try {
      const id = Number(req.params.id);
      const amount = Number(req.body.amount);

      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({ error: "Invalid auction." });
      }

      finishAuctions();
      placeBid(id, req.session.userId, amount);

      res.json({ success: true });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  }
);

// START CONVERSATION
app.post("/api/conversations", requireAuth, (req, res) => {
  try {
    const listingId = Number(req.body.listingId);

    if (!Number.isInteger(listingId) || listingId < 1) {
      return res.status(400).json({ error: "Invalid listing." });
    }

    const conversation = getOrCreateConversation(
      listingId,
      req.session.userId
    );

    res.status(201).json({
      conversationId: conversation.id
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// INBOX
app.get("/api/conversations", requireAuth, (req, res) => {
  try {
    const rows = getInbox(req.session.userId);

    res.json({
      conversations: rows.map(row => ({
        id: row.id,
        listingId: row.listing_id,
        listingTitle: row.title,
        otherUsername: row.other_username,
        lastMessage: row.last_message,
        unreadCount: row.unread_count
      }))
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({ error: "Could not load inbox." });
  }
});

// READ CONVERSATION
app.get(
  "/api/conversations/:id/messages",
  requireAuth,
  (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({
          error: "Invalid conversation."
        });
      }

      const rows = getMessages(id, req.session.userId);

      res.json({
        messages: rows.map(row => ({
          id: row.id,
          senderId: row.sender_id,
          body: row.body,
          createdAt: row.created_at,
          readAt: row.read_at
        }))
      });
    } catch (error) {
      res.status(404).json({ error: error.message });
    }
  }
);

// SEND MESSAGE
app.post(
  "/api/conversations/:id/messages",
  requireAuth,
  messageLimiter,
  (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({
          error: "Invalid conversation."
        });
      }

      const messageId = sendMessage(
        id,
        req.session.userId,
        req.body.body
      );

      res.status(201).json({
        success: true,
        messageId
      });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  }
);

// MARK MESSAGES READ
app.post(
  "/api/conversations/:id/read",
  requireAuth,
  (req, res) => {
    try {
      const id = Number(req.params.id);

      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({
          error: "Invalid conversation."
        });
      }

      markRead(id, req.session.userId);
      res.json({ success: true });
    } catch (error) {
      res.status(404).json({ error: error.message });
    }
  }
);

// AUTOMATIC AUCTION CLOSING
finishAuctions();

setInterval(() => {
  try {
    finishAuctions();
  } catch (error) {
    console.error("Auction closing error:", error.message);
  }
}, 60 * 1000);

// READ-ONLY JARVIS BUSINESS INTELLIGENCE API
// This endpoint is intended for server-to-server calls from JARVIS.
// It never returns customer email addresses, passwords, or message bodies.
const jarvisLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false
});

function requireJarvisKey(req, res, next) {
  const expected = process.env.JARVIS_ADMIN_API_KEY || "";
  const supplied = req.get("x-jarvis-admin-key") || "";

  if (expected.length < 32) {
    return res.status(503).json({
      error: "JARVIS server access is not configured."
    });
  }

  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);

  if (expectedBytes.length !== suppliedBytes.length ||
      !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  next();
}

app.get(
  "/api/jarvis/overview",
  jarvisLimiter,
  requireJarvisKey,
  (req, res) => {
    try {
      const count = (sql) => db.prepare(sql).get().count;
      const reviewQueue = db.prepare(`
        SELECT listings.id, listings.title, listings.status,
               listings.created_at AS createdAt, users.username AS seller
        FROM listings
        JOIN users ON users.id = listings.user_id
        WHERE listings.status IN ('pending', 'review')
        ORDER BY listings.created_at ASC
        LIMIT 10
      `).all();

      const recentListings = db.prepare(`
        SELECT listings.id, listings.title, listings.status,
               listings.created_at AS createdAt, users.username AS seller
        FROM listings
        JOIN users ON users.id = listings.user_id
        ORDER BY listings.created_at DESC
        LIMIT 10
      `).all();

      const activeAuctions = db.prepare(`
        SELECT auctions.id, auctions.current_bid AS currentBid,
               auctions.ends_at AS endsAt, listings.title
        FROM auctions
        JOIN listings ON listings.id = auctions.listing_id
        WHERE auctions.status = 'active'
        ORDER BY auctions.ends_at ASC
        LIMIT 10
      `).all();

      res.set("Cache-Control", "no-store");
      res.json({
        generatedAt: new Date().toISOString(),
        source: "MARKT application database",
        marketplace: {
          users: count("SELECT COUNT(*) AS count FROM users"),
          listings: count("SELECT COUNT(*) AS count FROM listings"),
          approvedListings: count("SELECT COUNT(*) AS count FROM listings WHERE status = 'approved'"),
          pendingReview: count("SELECT COUNT(*) AS count FROM listings WHERE status IN ('pending', 'review')"),
          rejectedListings: count("SELECT COUNT(*) AS count FROM listings WHERE status = 'rejected'"),
          conversations: count("SELECT COUNT(*) AS count FROM conversations"),
          messages: count("SELECT COUNT(*) AS count FROM messages"),
          unreadMessages: count("SELECT COUNT(*) AS count FROM messages WHERE read_at IS NULL"),
          activeAuctions: count("SELECT COUNT(*) AS count FROM auctions WHERE status = 'active'"),
          totalBids: count("SELECT COUNT(*) AS count FROM bids")
        },
        financials: {
          available: false,
          currency: "USD",
          platformFeeRate: 0.08,
          grossSales: null,
          platformFeeRevenue: null,
          refunds: null,
          payouts: null,
          netRevenue: null,
          reason: "MARKT checkout and Stripe payment records are not active yet. No revenue amount is inferred from listings or bids."
        },
        reviewQueue,
        recentListings,
        activeAuctions
      });
    } catch (error) {
      console.error("JARVIS overview error:", error.message);
      res.status(500).json({ error: "Could not load MARKT overview." });
    }
  }
);

// PAYMENTS NOT ACTIVE
app.post("/api/checkout", requireAuth, (req, res) => {
  res.status(501).json({
    error: "Checkout is not configured. No payment was taken."
  });
});

// UNKNOWN API ROUTES
app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found." });
});

// WEBSITE
app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC, "index.html"));
});

// ERRORS
app.use((err, req, res, next) => {
  console.error(err.message);

  if (res.headersSent) return next(err);

  res.status(400).json({
    error: err.message || "Request could not be completed."
  });
});

app.listen(PORT, () => {
  console.log(`MARKT running on port ${PORT}`);
});
