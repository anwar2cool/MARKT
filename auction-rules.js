
const db = require("./database");

function createAuction({
  listingId,
  startingBid,
  reservePrice,
  durationHours,
  sellerId
}) {
  if (!Number.isFinite(startingBid) || startingBid < 0.5) {
    throw new Error("Invalid starting bid.");
  }

  if (
    reservePrice !== null &&
    reservePrice !== undefined &&
    (!Number.isFinite(reservePrice) || reservePrice < startingBid)
  ) {
    throw new Error("Reserve price must be at least the starting bid.");
  }

  if (
    !Number.isInteger(durationHours) ||
    durationHours < 1 ||
    durationHours > 720
  ) {
    throw new Error("Auction duration must be between 1 and 720 hours.");
  }

  const listing = db.prepare(`
    SELECT * FROM listings
    WHERE id = ? AND user_id = ?
  `).get(listingId, sellerId);

  if (!listing) throw new Error("Listing not found.");
  if (listing.status !== "approved") {
    throw new Error("Listing must be approved first.");
  }

  const result = db.prepare(`
    INSERT INTO auctions
    (listing_id, starting_bid, reserve_price, current_bid,
     ends_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    listingId,
    startingBid,
    reservePrice ?? null,
    startingBid,
    Date.now() + durationHours * 60 * 60 * 1000,
    Date.now()
  );

  return Number(result.lastInsertRowid);
}

const placeBidTransaction = db.transaction((auctionId, bidderId, amount) => {
  const auction = db.prepare(`
    SELECT auctions.*, listings.user_id AS seller_id
    FROM auctions
    JOIN listings ON listings.id = auctions.listing_id
    WHERE auctions.id = ?
  `).get(auctionId);

  if (!auction || auction.status !== "active") {
    throw new Error("Auction is not active.");
  }

  if (auction.ends_at <= Date.now()) {
    throw new Error("Auction has ended.");
  }

  if (auction.seller_id === bidderId) {
    throw new Error("You cannot bid on your own listing.");
  }

  if (!Number.isFinite(amount) || amount <= auction.current_bid) {
    throw new Error("Your bid must exceed the current highest bid.");
  }

  const minimumBid = auction.current_bid === auction.starting_bid
    ? auction.starting_bid
    : auction.current_bid + 0.01;

  if (amount < minimumBid) {
    throw new Error("Bid is too low.");
  }

  db.prepare(`
    INSERT INTO bids (auction_id, bidder_id, amount, created_at)
    VALUES (?, ?, ?, ?)
  `).run(auctionId, bidderId, amount, Date.now());

  db.prepare(`
    UPDATE auctions SET current_bid = ? WHERE id = ?
  `).run(amount, auctionId);
});

function placeBid(auctionId, bidderId, amount) {
  placeBidTransaction(auctionId, bidderId, amount);
}

function finishAuctions() {
  const expired = db.prepare(`
    SELECT * FROM auctions
    WHERE status = 'active' AND ends_at <= ?
  `).all(Date.now());

  const finish = db.transaction(() => {
    for (const auction of expired) {
      const highest = db.prepare(`
        SELECT bidder_id, amount
        FROM bids
        WHERE auction_id = ?
        ORDER BY amount DESC, created_at ASC
        LIMIT 1
      `).get(auction.id);

      const reserveMet = auction.reserve_price === null ||
        (highest && highest.amount >= auction.reserve_price);

      if (highest && reserveMet) {
        db.prepare(`
          UPDATE auctions
          SET status = 'ended',
              winner_id = ?
          WHERE id = ?
        `).run(highest.bidder_id, auction.id);
      } else {
        db.prepare(`
          UPDATE auctions SET status = 'unsold'
          WHERE id = ?
        `).run(auction.id);
      }
    }
  });

  finish();
}

function getAuction(auctionId) {
  const auction = db.prepare(`
    SELECT auctions.*, listings.title, listings.image_url,
           listings.user_id AS seller_id
    FROM auctions
    JOIN listings ON listings.id = auctions.listing_id
    WHERE auctions.id = ?
  `).get(auctionId);

  if (!auction) return null;

  const highestBidder = db.prepare(`
    SELECT bidder_id, amount
    FROM bids
    WHERE auction_id = ?
    ORDER BY amount DESC, created_at ASC
    LIMIT 1
  `).get(auctionId);

  return {
    id: auction.id,
    listingId: auction.listing_id,
    title: auction.title,
    imageUrl: auction.image_url,
    startingBid: auction.starting_bid,
    currentBid: auction.current_bid,
    endsAt: auction.ends_at,
    status: auction.status,
    highestBidderId: highestBidder?.bidder_id ?? null,
    bidCount: db.prepare(
      "SELECT COUNT(*) AS count FROM bids WHERE auction_id = ?"
    ).get(auctionId).count
  };
}

module.exports = {
  createAuction,
  placeBid,
  finishAuctions,
  getAuction
};
