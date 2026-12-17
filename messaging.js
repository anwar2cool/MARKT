
const db = require("./database");

function getOrCreateConversation(listingId, buyerId) {
  const listing = db.prepare(`
    SELECT id, user_id FROM listings
    WHERE id = ? AND status = 'approved'
  `).get(listingId);

  if (!listing) throw new Error("Listing not found.");
  if (listing.user_id === buyerId) {
    throw new Error("You cannot message yourself.");
  }

  db.prepare(`
    INSERT OR IGNORE INTO conversations
    (listing_id, buyer_id, seller_id, created_at)
    VALUES (?, ?, ?, ?)
  `).run(listingId, buyerId, listing.user_id, Date.now());

  return db.prepare(`
    SELECT * FROM conversations
    WHERE listing_id = ? AND buyer_id = ?
  `).get(listingId, buyerId);
}

function sendMessage(conversationId, senderId, body) {
  const conversation = db.prepare(`
    SELECT * FROM conversations WHERE id = ?
  `).get(conversationId);

  if (!conversation ||
      (conversation.buyer_id !== senderId &&
       conversation.seller_id !== senderId)) {
    throw new Error("Conversation not found.");
  }

  const message = String(body || "").trim();

  if (!message || message.length > 2000) {
    throw new Error("Messages must be 1 to 2000 characters.");
  }

  const result = db.prepare(`
    INSERT INTO messages
    (conversation_id, sender_id, body, created_at)
    VALUES (?, ?, ?, ?)
  `).run(conversationId, senderId, message, Date.now());

  return Number(result.lastInsertRowid);
}

function getMessages(conversationId, userId) {
  const conversation = db.prepare(`
    SELECT * FROM conversations WHERE id = ?
  `).get(conversationId);

  if (!conversation ||
      (conversation.buyer_id !== userId &&
       conversation.seller_id !== userId)) {
    throw new Error("Conversation not found.");
  }

  return db.prepare(`
    SELECT id, sender_id, body, created_at, read_at
    FROM messages
    WHERE conversation_id = ?
    ORDER BY created_at ASC
    LIMIT 200
  `).all(conversationId);
}

function getInbox(userId) {
  return db.prepare(`
    SELECT
      c.id,
      c.listing_id,
      l.title,
      CASE
        WHEN c.buyer_id = ? THEN seller.username
        ELSE buyer.username
      END AS other_username,
      (SELECT body FROM messages
       WHERE conversation_id = c.id
       ORDER BY created_at DESC LIMIT 1) AS last_message,
      (SELECT COUNT(*) FROM messages
       WHERE conversation_id = c.id
       AND sender_id != ?
       AND read_at IS NULL) AS unread_count
    FROM conversations c
    JOIN listings l ON l.id = c.listing_id
    JOIN users buyer ON buyer.id = c.buyer_id
    JOIN users seller ON seller.id = c.seller_id
    WHERE c.buyer_id = ? OR c.seller_id = ?
    ORDER BY c.created_at DESC
  `).all(userId, userId, userId, userId);
}

function markRead(conversationId, userId) {
  const conversation = db.prepare(`
    SELECT * FROM conversations WHERE id = ?
  `).get(conversationId);

  if (!conversation ||
      (conversation.buyer_id !== userId &&
       conversation.seller_id !== userId)) {
    throw new Error("Conversation not found.");
  }

  db.prepare(`
    UPDATE messages
    SET read_at = ?
    WHERE conversation_id = ?
    AND sender_id != ?
    AND read_at IS NULL
  `).run(Date.now(), conversationId, userId);
}

module.exports = {
  getOrCreateConversation,
  sendMessage,
  getMessages,
  getInbox,
  markRead
};
