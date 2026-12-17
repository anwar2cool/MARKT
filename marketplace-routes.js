
const db = require("./database");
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

const rateLimit = require("express-rate-limit");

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

function registerMarketplaceRoutes(app, requireAuth) {
  // Public list of active auctions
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
        auctions: rows.map(row => getAuction(row.id))
      });
    } catch (error) {
      console.error("Auction list error:", error.message);
      res.status(500).json({ error: "Could not load auctions." });
    }
  });

  // Public details for one auction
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

  // Seller creates an auction from an approved listing
  app.post("/api/auctions", requireAuth, (req, res) => {
    try {
      const listingId = Number(req.body.listingId);
      const startingBid = Number(req.body.startingBid);
      const reservePrice = req.body.reservePrice === "" ||
        req.body.reservePrice === null ||
        req.body.reservePrice === undefined
          ? null
          : Number(req.body.reservePrice);
      const durationHours = Number(req.body.durationHours);

      if (!Number.isInteger(listingId) || listingId < 1) {
        return res.status(400).json({ error: "Choose a valid listing." });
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
        auctionId,
        message: "Your auction has been created."
      });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  });

  // Public bid history without exposing bidder identities
  app.get("/api/auctions/:id/bids", (req, res) => {
    const auctionId = Number(req.params.id);

    if (!Number.isInteger(auctionId) || auctionId < 1) {
      return res.status(400).json({ error: "Invalid auction." });
    }

    const auction = getAuction(auctionId);
    if (!auction) {
      return res.status(404).json({ error: "Auction not found." });
    }

    const bids = db.prepare(`
      SELECT amount, created_at
      FROM bids
      WHERE auction_id = ?
      ORDER BY amount DESC, created_at ASC
      LIMIT 100
    `).all(auctionId);

    res.json({
      bids: bids.map((bid, index) => ({
        bidNumber: index + 1,
        amount: bid.amount,
        createdAt: bid.created_at
      }))
    });
  });

  // Place a bid
  app.post(
    "/api/auctions/:id/bids",
    requireAuth,
    bidLimiter,
    (req, res) => {
      try {
        const auctionId = Number(req.params.id);
        const amount = Number(req.body.amount);

        if (!Number.isInteger(auctionId) || auctionId < 1) {
          return res.status(400).json({ error: "Invalid auction." });
        }

        finishAuctions();
        placeBid(auctionId, req.session.userId, amount);

        res.json({ success: true, message: "Your bid was submitted." });
      } catch (error) {
        res.status(400).json({ error: error.message });
      }
    }
  );

  // Buyer starts a conversation about an approved listing
  app.post("/api/conversations", requireAuth, (req, res) => {
    try {
      const listingId = Number(req.body.listingId);

      if (!Number.isInteger(listingId) || listingId < 1) {
        return res.status(400).json({ error: "Choose a valid listing." });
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

  // Signed-in user's inbox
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
      console.error("Inbox error:", error.message);
      res.status(500).json({ error: "Could not load your inbox." });
    }
  });

  // Read messages in a conversation
  app.get(
    "/api/conversations/:id/messages",
    requireAuth,
    (req, res) => {
      try {
        const conversationId = Number(req.params.id);

        if (!Number.isInteger(conversationId) || conversationId < 1) {
          return res.status(400).json({ error: "Invalid conversation." });
        }

        const rows = getMessages(conversationId, req.session.userId);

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

  // Send a message
  app.post(
    "/api/conversations/:id/messages",
    requireAuth,
    messageLimiter,
    (req, res) => {
      try {
        const conversationId = Number(req.params.id);

        if (!Number.isInteger(conversationId) || conversationId < 1) {
          return res.status(400).json({ error: "Invalid conversation." });
        }

        const messageId = sendMessage(
          conversationId,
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

  // Mark incoming messages as read
  app.post(
    "/api/conversations/:id/read",
    requireAuth,
    (req, res) => {
      try {
        const conversationId = Number(req.params.id);

        if (!Number.isInteger(conversationId) || conversationId < 1) {
          return res.status(400).json({ error: "Invalid conversation." });
        }

        markRead(conversationId, req.session.userId);
        res.json({ success: true });
      } catch (error) {
        res.status(404).json({ error: error.message });
      }
    }
  );

  // Close expired auctions automatically
  finishAuctions();
  setInterval(() => {
    try {
      finishAuctions();
    } catch (error) {
      console.error("Auction closing error:", error.message);
    }
  }, 60 * 1000);
}

module.exports = registerMarketplaceRoutes;
