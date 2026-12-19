// assets/js/groupTrade.js?v=20261212c
// GEPT 共學小組「卡牌互助中心」純 Firebase RTDB 正式引擎（直接送卡 ＋ 自由換卡，重複卡保護 >= 2 張）

import { DB_PATHS, getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { getTaipeiTodayKey, pushGroupFeed } from "./groupStore.js?v=20261219a";
import { isSecretCardId } from "./cardRules.js?v=20261219a";

function assertNotSecretCard(card, cardsMeta = null) {
  if (!card) return;
  if (card.isSecret === true || String(card.rarity || "").trim().toUpperCase() === "SP") {
    throw new Error(`「${card.name || card.id}」為終極隱藏卡，僅限本人集滿 12 張親自抽卡獲得，不可贈送或交換！`);
  }
  if (cardsMeta && isSecretCardId(card.id, cardsMeta)) {
    throw new Error(`「${card.name || card.id}」為終極隱藏卡，僅限本人集滿 12 張親自抽卡獲得，不可贈送或交換！`);
  }
}

export const MAX_DAILY_TRADES = 3;
export const MAX_DAILY_GIFTS = 5;
export const ANY_CARD_ID = "__ANY_SAME_RARITY__";

function getActor() {
  const snap = window.UserStore?.getState?.() || {};
  const uid = String(snap.userId || "").trim().toUpperCase();
  const p = snap.profile || {};
  const name = String(p.name || "").trim() || uid;
  return { uid, name, cards: p.cards || {} };
}

function assertDb(db) {
  const inst = db || getFirebaseDb();
  if (!inst) throw new Error("無法連線至 Firebase 雲端資料庫");
  return inst;
}

export function normalizeCardImg(rawUrl) {
  const url = String(rawUrl || "").trim();
  if (!url) return "";
  const m = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/(.+)$/i);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url;
}

export function countUserGiftsSentToday(giftsObj = {}, uid = "") {
  const today = getTaipeiTodayKey();
  const cleanUid = String(uid || "").toUpperCase();
  return Object.values(giftsObj || {}).filter(
    (g) => g && g.fromUid === cleanUid && (g.createdDate || getTaipeiTodayKey(g.createdAt || 0)) === today
  ).length;
}

/**
 * 自動領取寄給目前登入帳號的待領贈卡與已完成交換卡（避免遺漏入庫）
 */
export async function claimPendingIncomingCards(groupId, grpSnapshot, db = getFirebaseDb()) {
  const inst = db || getFirebaseDb();
  const actor = getActor();
  const store = window.UserStore;
  if (!inst || !groupId || !actor.uid || !store?.updateProfile || !grpSnapshot) return 0;

  let receivedCount = 0;
  const gifts = grpSnapshot.gifts || {};
  for (const [gid, g] of Object.entries(gifts)) {
    if (!g || g.status !== "pending" || g.toUid !== actor.uid || !g.cardId) continue;
    const tx = await inst.ref(`${DB_PATHS.GROUPS}/${groupId}/gifts/${gid}/status`).transaction((cur) => {
      return cur === "pending" ? "claimed" : undefined;
    });
    if (tx.committed) {
      await store.updateProfile((p) => {
        p.cards = p.cards || {};
        p.cards[g.cardId] = Number(p.cards[g.cardId] || 0) + 1;
      }, "group:giftReceived");
      receivedCount++;
    }
  }

  const trades = grpSnapshot.trades || {};
  for (const [tid, tr] of Object.entries(trades)) {
    if (!tr || tr.status !== "completed" || tr.fromUid !== actor.uid || tr.fromClaimed || !tr.deliveredCardId) continue;
    const tx = await inst.ref(`${DB_PATHS.GROUPS}/${groupId}/trades/${tid}/fromClaimed`).transaction((cur) => {
      return cur ? undefined : true;
    });
    if (tx.committed) {
      await store.updateProfile((p) => {
        p.cards = p.cards || {};
        p.cards[tr.deliveredCardId] = Number(p.cards[tr.deliveredCardId] || 0) + 1;
      }, "group:tradeDelivered");
      receivedCount++;
    }
  }

  if (receivedCount > 0) {
    window.forceSyncHeaderFromStore?.();
  }
  return receivedCount;
}

export async function sendDirectCardGift(groupId, { card, targetUid, targetName, allGifts = {}, cardsMeta = null } = {}, db = getFirebaseDb()) {
  const inst = assertDb(db);
  const actor = getActor();
  const store = window.UserStore;
  if (!groupId || !card?.id) throw new Error("請選擇要贈送的重複卡牌");
  assertNotSecretCard(card, cardsMeta);
  const cleanTarget = String(targetUid || "").trim().toUpperCase();
  if (!cleanTarget || cleanTarget === actor.uid) throw new Error("請選擇一位同組隊友");

  if (countUserGiftsSentToday(allGifts, actor.uid) >= MAX_DAILY_GIFTS) {
    throw new Error(`今日贈卡次數已達上限（每日最多 ${MAX_DAILY_GIFTS} 張）`);
  }
  const curCnt = Number(actor.cards?.[card.id] || 0);
  if (curCnt < 2) {
    throw new Error(`「${card.name}」目前僅有 ${curCnt} 張，為保護圖鑑至少須持有 2 張以上才能送人喔！`);
  }

  const gid = `gf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const giftObj = {
    id: gid,
    status: "pending",
    fromUid: actor.uid,
    fromName: actor.name,
    toUid: cleanTarget,
    toName: targetName || cleanTarget,
    cardId: card.id,
    cardName: card.name || card.id,
    createdAt: Date.now(),
    createdDate: getTaipeiTodayKey()
  };

  if (store?.updateProfile) {
    await store.updateProfile((p) => {
      p.cards = p.cards || {};
      if (Number(p.cards[card.id] || 0) >= 2) p.cards[card.id] -= 1;
    }, "group:giftSent");
    window.forceSyncHeaderFromStore?.();
  }

  await inst.ref(`${DB_PATHS.GROUPS}/${groupId}/gifts/${gid}`).set(giftObj);
  await pushGroupFeed(groupId, {
    type: "card_gift",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: { targetUid: cleanTarget, targetName: giftObj.toName, cardName: giftObj.cardName }
  }, inst);
  return giftObj;
}

export async function createTradeOffer(groupId, { offerCard, wantCard = null, cardsMeta = null } = {}, db = getFirebaseDb()) {
  const inst = assertDb(db);
  const actor = getActor();
  const store = window.UserStore;
  if (!groupId || !offerCard?.id) throw new Error("請選擇要上架交換的多餘卡牌");
  assertNotSecretCard(offerCard, cardsMeta);
  if (wantCard?.id && wantCard.id !== ANY_CARD_ID) assertNotSecretCard(wantCard, cardsMeta);
  const curCnt = Number(actor.cards?.[offerCard.id] || 0);
  if (curCnt < 2) {
    throw new Error(`「${offerCard.name}」目前僅有 ${curCnt} 張，至少須持有 2 張以上才能上架交換！`);
  }

  const tid = `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const wantId = wantCard?.id || ANY_CARD_ID;
  const tradeObj = {
    id: tid,
    status: "open",
    fromUid: actor.uid,
    fromName: actor.name,
    offerCardId: offerCard.id,
    offerCardName: offerCard.name || offerCard.id,
    offerCategory: offerCard.category || "精選",
    offerRarity: String(offerCard.rarity || "N").toUpperCase(),
    offerImageUrl: normalizeCardImg(offerCard.imageUrl),
    wantCardId: wantId,
    wantCardName: wantId === ANY_CARD_ID ? "任一張重複卡（不指定）" : (wantCard.name || wantId),
    fromClaimed: false,
    createdAt: Date.now()
  };

  if (store?.updateProfile) {
    await store.updateProfile((p) => {
      p.cards = p.cards || {};
      if (Number(p.cards[offerCard.id] || 0) >= 2) p.cards[offerCard.id] -= 1;
    }, "group:tradeCreate");
    window.forceSyncHeaderFromStore?.();
  }

  await inst.ref(`${DB_PATHS.GROUPS}/${groupId}/trades/${tid}`).set(tradeObj);
  return tradeObj;
}

export async function cancelTradeOffer(groupId, tradeId, db = getFirebaseDb()) {
  const inst = assertDb(db);
  const actor = getActor();
  const store = window.UserStore;
  const trRef = inst.ref(`${DB_PATHS.GROUPS}/${groupId}/trades/${tradeId}`);
  let offerCardId = "";
  const tx = await trRef.transaction((tr) => {
    if (!tr || tr.status !== "open" || tr.fromUid !== actor.uid) return undefined;
    offerCardId = tr.offerCardId;
    return { ...tr, status: "cancelled", cancelledAt: Date.now() };
  });
  if (!tx.committed || !offerCardId) throw new Error("無法取消此掛單（可能已被交換）");

  if (store?.updateProfile) {
    await store.updateProfile((p) => {
      p.cards = p.cards || {};
      p.cards[offerCardId] = Number(p.cards[offerCardId] || 0) + 1;
    }, "group:tradeCancel");
    window.forceSyncHeaderFromStore?.();
  }
}

export async function acceptTradeOffer(groupId, tradeId, myCard, db = getFirebaseDb(), cardsMeta = null) {
  const inst = assertDb(db);
  const actor = getActor();
  const store = window.UserStore;
  if (!myCard?.id) throw new Error("請選擇要拿來交換的重複卡牌");
  assertNotSecretCard(myCard, cardsMeta);
  if (Number(actor.cards?.[myCard.id] || 0) < 2) {
    throw new Error(`「${myCard.name}」至少須持有 2 張以上才能用來交換喔！`);
  }

  const trRef = inst.ref(`${DB_PATHS.GROUPS}/${groupId}/trades/${tradeId}`);
  let finalTrade = null;
  const tx = await trRef.transaction((tr) => {
    if (!tr || tr.status !== "open" || tr.fromUid === actor.uid) return undefined;
    finalTrade = {
      ...tr,
      status: "completed",
      toUid: actor.uid,
      toName: actor.name,
      deliveredCardId: myCard.id,
      deliveredCardName: myCard.name || myCard.id,
      completedAt: Date.now()
    };
    return finalTrade;
  });

  if (!tx.committed || !finalTrade) throw new Error("此交換單已完成或已取消");

  if (store?.updateProfile) {
    await store.updateProfile((p) => {
      p.cards = p.cards || {};
      if (Number(p.cards[myCard.id] || 0) >= 2) p.cards[myCard.id] -= 1;
      p.cards[finalTrade.offerCardId] = Number(p.cards[finalTrade.offerCardId] || 0) + 1;
    }, "group:tradeAccept");
    window.forceSyncHeaderFromStore?.();
  }

  await pushGroupFeed(groupId, {
    type: "trade_done",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: {
      partnerName: finalTrade.fromName,
      deliveredCardName: myCard.name || myCard.id,
      offerCardName: finalTrade.offerCardName
    }
  }, inst);
  return finalTrade;
}
