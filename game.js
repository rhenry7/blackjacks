(() => {
  "use strict";

  // ---------- Config ----------
  const NUM_DECKS = 6;
  const RESHUFFLE_AT = Math.floor(52 * NUM_DECKS * 0.25); // cut card at 75% penetration
  const START_BANK = 1000;
  const DEAL_DELAY = 380;
  const STORAGE_KEY = "blackjack.bank";

  const SUITS = ["hearts", "diamonds", "clubs", "spades"];
  const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const RED = new Set(["hearts", "diamonds"]);

  // Pip centres as [x%, y%]; pips below the midline are drawn upside down.
  const PIPS = {
    2: [[50, 22], [50, 78]],
    3: [[50, 22], [50, 50], [50, 78]],
    4: [[35, 22], [65, 22], [35, 78], [65, 78]],
    5: [[35, 22], [65, 22], [50, 50], [35, 78], [65, 78]],
    6: [[35, 22], [65, 22], [35, 50], [65, 50], [35, 78], [65, 78]],
    7: [[35, 22], [65, 22], [50, 35.5], [35, 50], [65, 50], [35, 78], [65, 78]],
    8: [[35, 22], [65, 22], [50, 35.5], [35, 50], [65, 50], [50, 64.5], [35, 78], [65, 78]],
    9: [[35, 22], [65, 22], [35, 40.3], [65, 40.3], [50, 50], [35, 59.7], [65, 59.7], [35, 78], [65, 78]],
    10: [[35, 22], [65, 22], [50, 30.6], [35, 40.3], [65, 40.3], [35, 59.7], [65, 59.7], [50, 69.4], [35, 78], [65, 78]],
  };

  // ---------- State ----------
  let shoe = [];
  let dealer = [];
  let player = [];
  let bank = loadBank();
  let bet = 0;        // chips currently on the betting spot
  let wager = 0;      // amount at risk this round (doubles on Double)
  let lastBet = 0;
  let phase = "betting"; // betting | player | dealer | done
  let busy = false;

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const el = {
    bank: $("bank"), bet: $("bet"), message: $("message"),
    dealerCards: $("dealer-cards"), playerCards: $("player-cards"),
    dealerTotal: $("dealer-total"), playerTotal: $("player-total"),
    betting: $("betting"), actions: $("actions"),
    deal: $("btn-deal"), clear: $("btn-clear"), rebuy: $("btn-rebuy"),
    hit: $("btn-hit"), stand: $("btn-stand"), double: $("btn-double"),
    chips: document.querySelectorAll(".chip"),
  };

  // ---------- Persistence ----------
  function loadBank() {
    try {
      const v = parseInt(localStorage.getItem(STORAGE_KEY), 10);
      return Number.isFinite(v) && v >= 0 ? v : START_BANK;
    } catch { return START_BANK; }
  }
  function saveBank() {
    try { localStorage.setItem(STORAGE_KEY, String(bank)); } catch { /* ignore */ }
  }

  // ---------- Shoe ----------
  function buildShoe() {
    const cards = [];
    for (let d = 0; d < NUM_DECKS; d++)
      for (const suit of SUITS)
        for (const rank of RANKS) cards.push({ rank, suit });
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  // ---------- Scoring ----------
  function cardValue(c) {
    if (c.rank === "A") return 11;
    if ("JQK".includes(c.rank)) return 10;
    return Number(c.rank);
  }
  function score(hand) {
    let total = 0, aces = 0;
    for (const c of hand) {
      if (c.hidden) continue;
      total += cardValue(c);
      if (c.rank === "A") aces++;
    }
    while (total > 21 && aces) { total -= 10; aces--; }
    return { total, soft: aces > 0 };
  }
  const isBlackjack = (hand) => hand.length === 2 && score(hand.map(c => ({ ...c, hidden: false }))).total === 21;

  // ---------- Card rendering ----------
  function suitSvg(suit, cls = "") {
    return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true"><use href="#s-${suit}"/></svg>`;
  }

  function faceHTML(card) {
    const red = RED.has(card.suit) ? " red" : "";
    if ("JQK".includes(card.rank)) {
      return `<div class="face"><img src="assets/cards/${card.rank}-${card.suit}.webp" alt="" draggable="false"></div>`;
    }
    const rankCls = card.rank === "10" ? "r ten" : "r";
    const idx = (pos) => `<div class="idx ${pos}"><span class="${rankCls}">${card.rank}</span>${suitSvg(card.suit)}</div>`;
    let middle;
    if (card.rank === "A") {
      const dark = RED.has(card.suit) ? "" : " dark";
      middle = `<div class="ace-medal${dark}">${suitSvg(card.suit)}</div>`;
    } else {
      middle = PIPS[card.rank].map(([x, y]) =>
        `<svg class="pip${y > 50 ? " flip" : ""}" style="left:${x}%;top:${y}%" viewBox="0 0 100 100" aria-hidden="true"><use href="#s-${card.suit}"/></svg>`
      ).join("");
    }
    return `<div class="face${red}">${idx("tl")}${middle}${idx("br")}</div>`;
  }

  const SUIT_NAMES = { hearts: "Hearts", diamonds: "Diamonds", clubs: "Clubs", spades: "Spades" };
  const RANK_NAMES = { A: "Ace", J: "Jack", Q: "Queen", K: "King" };
  const cardLabel = (c) => `${RANK_NAMES[c.rank] || c.rank} of ${SUIT_NAMES[c.suit]}`;

  function makeCardEl(card) {
    const div = document.createElement("div");
    div.className = "card" + (card.hidden ? " down" : "");
    div.setAttribute("role", "img");
    div.setAttribute("aria-label", card.hidden ? "Face-down card" : cardLabel(card));
    div.innerHTML = `<div class="card-inner">${faceHTML(card)}<div class="back"></div></div>`;
    card.el = div;
    return div;
  }

  function reveal(card) {
    if (!card.hidden) return;
    card.hidden = false;
    card.el.classList.remove("down");
    card.el.setAttribute("aria-label", cardLabel(card));
  }

  // ---------- UI updates ----------
  const money = (n) => "$" + n.toLocaleString("en-US");

  function renderTotals() {
    for (const [hand, node] of [[player, el.playerTotal], [dealer, el.dealerTotal]]) {
      if (!hand.length) { node.hidden = true; continue; }
      const { total, soft } = score(hand);
      node.hidden = false;
      node.className = "total";
      if (total > 21) { node.textContent = `${total} Bust`; node.classList.add("bust"); }
      else if (isBlackjack(hand) && !hand.some(c => c.hidden)) { node.textContent = "Blackjack"; node.classList.add("bj"); }
      else node.textContent = soft && total < 21 ? `Soft ${total}` : String(total);
    }
  }

  function renderControls() {
    el.bank.textContent = money(bank);
    el.bet.textContent = money(phase === "betting" || phase === "done" ? bet : wager);

    const betting = phase === "betting" || phase === "done";
    el.betting.hidden = !betting;
    el.actions.hidden = betting;

    el.chips.forEach(ch => { ch.disabled = busy || Number(ch.dataset.v) > bank - bet; });
    el.deal.disabled = busy || bet <= 0;
    el.clear.disabled = busy || bet <= 0;
    const broke = betting && bank + bet < 5;
    el.rebuy.hidden = !broke;
    el.deal.hidden = broke;

    el.hit.disabled = busy || phase !== "player";
    el.stand.disabled = busy || phase !== "player";
    el.double.disabled = busy || phase !== "player" || player.length !== 2 || bank < wager;
  }

  function showMessage(text, delta = null, kind = "") {
    el.message.className = "message show " + kind;
    el.message.innerHTML = text + (delta === null ? "" :
      `<span class="delta">${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${money(Math.abs(delta))}</span>`);
  }
  function hideMessage() { el.message.className = "message"; el.message.textContent = ""; }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  async function dealTo(hand, container, { hidden = false } = {}) {
    const card = shoe.pop();
    card.hidden = hidden;
    hand.push(card);
    container.appendChild(makeCardEl(card));
    renderTotals();
    await sleep(DEAL_DELAY);
    return card;
  }

  // ---------- Game flow ----------
  function addChip(v) {
    if (busy || !(phase === "betting" || phase === "done")) return;
    if (bet + v > bank) return;
    bet += v;
    renderControls();
  }

  function clearBet() {
    if (busy) return;
    bet = 0;
    renderControls();
  }

  async function deal() {
    if (busy || bet <= 0 || bet > bank) return;
    busy = true;
    hideMessage();

    // Clear the table
    dealer = []; player = [];
    el.dealerCards.innerHTML = ""; el.playerCards.innerHTML = "";
    renderTotals();

    if (shoe.length < RESHUFFLE_AT) {
      shoe = buildShoe();
      showMessage("Shuffling…");
      await sleep(700);
      hideMessage();
    }

    wager = bet;
    lastBet = bet;
    bank -= wager;
    saveBank();
    phase = "player";
    renderControls();

    await dealTo(player, el.playerCards);
    await dealTo(dealer, el.dealerCards);
    await dealTo(player, el.playerCards);
    await dealTo(dealer, el.dealerCards, { hidden: true });

    const pBJ = isBlackjack(player);
    const dBJ = isBlackjack(dealer);

    if (dBJ || pBJ) {
      await sleep(150);
      reveal(dealer[1]);
      renderTotals();
      await sleep(500);
      if (pBJ && dBJ) return finish("push", "Both have Blackjack — push");
      if (dBJ) return finish("lose", "Dealer has Blackjack");
      return finish("blackjack", "Blackjack!");
    }

    busy = false;
    renderControls();
  }

  async function hit() {
    if (busy || phase !== "player") return;
    busy = true;
    renderControls();
    await dealTo(player, el.playerCards);
    const { total } = score(player);
    if (total > 21) {
      reveal(dealer[1]);
      renderTotals();
      await sleep(400);
      return finish("lose", "Bust");
    }
    busy = false;
    if (total === 21) return stand();
    renderControls();
  }

  async function doubleDown() {
    if (busy || phase !== "player" || player.length !== 2 || bank < wager) return;
    bank -= wager;
    wager *= 2;
    saveBank();
    busy = true;
    renderControls();
    await dealTo(player, el.playerCards);
    if (score(player).total > 21) {
      reveal(dealer[1]);
      renderTotals();
      await sleep(400);
      return finish("lose", "Bust");
    }
    busy = false;
    return stand();
  }

  async function stand() {
    if (busy || phase !== "player") return;
    busy = true;
    phase = "dealer";
    renderControls();

    reveal(dealer[1]);
    renderTotals();
    await sleep(600);

    while (score(dealer).total < 17) {
      await dealTo(dealer, el.dealerCards);
    }
    await sleep(250);

    const p = score(player).total;
    const d = score(dealer).total;
    if (d > 21) return finish("win", "Dealer busts — you win");
    if (p > d) return finish("win", "You win");
    if (p < d) return finish("lose", "Dealer wins");
    return finish("push", "Push");
  }

  function finish(result, text) {
    let payout = 0;
    if (result === "blackjack") payout = Math.floor(wager * 2.5);
    else if (result === "win") payout = wager * 2;
    else if (result === "push") payout = wager;
    bank += payout;
    saveBank();

    const delta = payout - wager;
    showMessage(text, delta, delta > 0 ? "win" : "");

    phase = "done";
    // Leave the same bet up for a quick re-deal if it's still affordable
    bet = lastBet <= bank ? lastBet : 0;
    busy = false;
    renderTotals();
    renderControls();
  }

  function rebuy() {
    bank = START_BANK;
    bet = 0;
    saveBank();
    hideMessage();
    renderControls();
  }

  // ---------- Wiring ----------
  el.chips.forEach(ch => ch.addEventListener("click", () => addChip(Number(ch.dataset.v))));
  el.clear.addEventListener("click", clearBet);
  el.deal.addEventListener("click", deal);
  el.rebuy.addEventListener("click", rebuy);
  el.hit.addEventListener("click", hit);
  el.stand.addEventListener("click", stand);
  el.double.addEventListener("click", doubleDown);

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (phase === "player") {
      if (k === "h") hit();
      else if (k === "s") stand();
      else if (k === "d") doubleDown();
    } else if ((k === "enter" || k === " ") && document.activeElement?.tagName !== "BUTTON") {
      e.preventDefault();
      deal();
    }
  });

  // Preload court-card art so it doesn't pop in mid-deal
  for (const s of SUITS) for (const r of "JQK") { const i = new Image(); i.src = `assets/cards/${r}-${s}.webp`; }
  new Image().src = "assets/cards/back.svg";

  shoe = buildShoe();
  renderControls();
})();
