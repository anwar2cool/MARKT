
const api = async (url, options = {}) => {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }

  return data;
};

const escapeHTML = (value) => {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
};

const money = (value) => {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD"
  }).format(Number(value) || 0);
};

const auctionList = document.querySelector("#auction-list");

if (auctionList) {
  loadAuctions();
}

async function loadAuctions() {
  try {
    const result = await api("/api/auctions");
    const auctions = result.auctions || [];

    if (!auctions.length) {
      auctionList.innerHTML = "<p>No active auctions right now.</p>";
      return;
    }

    auctionList.innerHTML = auctions.map((auction) => `
      <article class="listing-card">
        <img
          src="${escapeHTML(auction.image || "")}"
          alt="${escapeHTML(auction.title)}"
          onerror="this.style.display='none'"
        >
        <div class="listing-card-content">
          <h2>${escapeHTML(auction.title)}</h2>
          <p>Current bid: <strong>${money(auction.currentBid)}</strong></p>
          <p>Starting bid: ${money(auction.startingBid)}</p>
          <p>Ends: ${new Date(auction.endsAt).toLocaleString()}</p>
          <form class="bid-form" data-auction-id="${Number(auction.id)}">
            <input
              name="amount"
              type="number"
              min="0.50"
              step="0.01"
              placeholder="Your bid"
              required
            >
            <button type="submit">Place bid</button>
          </form>
          <p class="bid-status" role="status"></p>
        </div>
      </article>
    `).join("");

  } catch (error) {
    auctionList.textContent = error.message;
  }
}

document.addEventListener("submit", async (event) => {
  const form = event.target.closest(".bid-form");
  if (!form) return;

  event.preventDefault();

  const auctionId = form.dataset.auctionId;
  const amount = Number(new FormData(form).get("amount"));
  const status = form.querySelector(".bid-status");

  try {
    status.textContent = "Submitting bid...";

    await api(`/api/auctions/${auctionId}/bids`, {
      method: "POST",
      body: JSON.stringify({ amount })
    });

    status.textContent = "Your bid was submitted.";
    await loadAuctions();

  } catch (error) {
    status.textContent = error.message;
  }
});

const conversationList = document.querySelector("#conversation-list");
const chatMessages = document.querySelector("#chat-messages");
const chatHeading = document.querySelector("#chat-heading");
const messageForm = document.querySelector("#message-form");

let activeConversation = null;

if (conversationList) {
  loadInbox();
}

async function loadInbox() {
  try {
    const result = await api("/api/conversations");
    const conversations = result.conversations || [];

    if (!conversations.length) {
      conversationList.innerHTML = "<p>No conversations yet.</p>";
      return;
    }

    conversationList.innerHTML = conversations.map((conversation) => `
      <button
        class="conversation-item"
        type="button"
        data-conversation-id="${Number(conversation.id)}"
      >
        <strong>${escapeHTML(conversation.otherUsername)}</strong>
        <span>${escapeHTML(conversation.listingTitle)}</span>
        <small>${escapeHTML(conversation.lastMessage || "No messages yet")}</small>
        ${Number(conversation.unreadCount) > 0
          ? `<span>${Number(conversation.unreadCount)} unread</span>`
          : ""}
      </button>
    `).join("");

  } catch (error) {
    conversationList.textContent = error.message;
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest(".conversation-item");
  if (!button) return;

  activeConversation = Number(button.dataset.conversationId);
  await loadMessages();
});

async function loadMessages() {
  if (!activeConversation) return;

  try {
    const result = await api(
      `/api/conversations/${activeConversation}/messages`
    );

    chatHeading.innerHTML = "<h2>Conversation</h2>";

    const messages = result.messages || [];

    chatMessages.innerHTML = messages.length
      ? messages.map((message) => `
          <article class="chat-message">
            <p>${escapeHTML(message.body)}</p>
            <small>${new Date(message.createdAt).toLocaleString()}</small>
          </article>
        `).join("")
      : "<p>No messages yet. Start the conversation.</p>";

    chatMessages.scrollTop = chatMessages.scrollHeight;

    await api(`/api/conversations/${activeConversation}/read`, {
      method: "POST",
      body: JSON.stringify({})
    });

    await loadInbox();

  } catch (error) {
    chatMessages.textContent = error.message;
  }
}

if (messageForm) {
  messageForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const input = document.querySelector("#message-input");
    const status = document.querySelector("#message-status");
    const body = input.value.trim();

    if (!activeConversation) {
      status.textContent = "Choose a conversation first.";
      return;
    }

    if (!body) return;

    try {
      await api(`/api/conversations/${activeConversation}/messages`, {
        method: "POST",
        body: JSON.stringify({ body })
      });

      input.value = "";
      status.textContent = "";
      await loadMessages();

    } catch (error) {
      status.textContent = error.message;
    }
  });
}
