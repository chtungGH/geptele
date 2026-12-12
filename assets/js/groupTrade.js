// assets/js/groupTrade.js?v=20261210d
// GEPT 共學小組「卡牌互助中心」引擎（直接送卡 ＋ 自由換卡，重複卡保護 >= 2 張）

import { getFirebaseDb } from "./firebaseConfig.js?v=20261212a";
import { isTrialMode } from "./accessGate.js?v=20261212a";
import {
  getTaipeiTodayKey,
  isUsingLocalSandbox,
  getSandboxRootForTrade,
  saveSandboxRootForTrade,
  pushGroupFeed
} from "./groupStore.js?v=20261212b";

export const MAX_DAILY_TRADES = 3;
export const MAX_DAILY_GIFTS = 5;
export const ANY_CARD_ID = "__ANY_SAME_RARITY__";

function notifySandboxChanged() {
  try { window.dispatchEvent(new CustomEvent("gept:sandbox-group-updated")); } catch {}
}

function getActor() {
  const snap = window.UserStore?.getState?.() || {};
  const uid = String(snap.userId || "50TEST").trim().toUpperCase();
  const p = snap.profile || {};
  const name = String(p.name || "").trim() || (uid === "50TEST" ? "試用學員" : uid);
  return { uid, name, cards: p.cards || {} };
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
  return Object.values(giftsObj || {}).filter((g) => g && g.fromUid === cleanUid && (g.createdDate || getTaipeiTodayKey(g.createdAt || 0)) === today).length;
}

export async function sendDirectCardGift(groupId, { card, targetUid, targetName, allGifts = {} } = {}, db = getFirebaseDb()) {
  const actor = getActor();
  const store = window.UserStore;
  if (!groupId || !card?.id) throw new Error("請選擇要贈送的重複卡牌");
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

  if (isUsingLocalSandbox() || isTrialMode() || !db) {
    const sb = getSandboxRootForTrade();
    const grp = sb.groups[groupId];
    if (grp) {
      grp.gifts = grp.gifts || {};
      grp.gifts[gid] = giftObj;
      if (grp.members?.[cleanTarget]?.wishlist) {
        grp.members[cleanTarget].wishlist = grp.members[cleanTarget].wishlist.filter((id) => id !== card.id);
      }
      saveSandboxRootForTrade(sb);
      notifySandboxChanged();
    }
  }

  await pushGroupFeed(groupId, {
    type: "card_gift",
    actorUid: actor.uid,
    actorName: actor.name,
    payload: { targetUid: cleanTarget, targetName: giftObj.toName, cardName: giftObj.cardName }
  }, db);
  return giftObj;
}

export async function createTradeOffer(groupId, { offerCard, wantCard = null } = {}, db = getFirebaseDb()) {
  const actor = getActor();
  const store = window.UserStore;
  if (!groupId || !offerCard?.id) throw new Error("請選擇要上架交換的多餘卡牌");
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
    createdAt: Date.now()
  };

  if (store?.updateProfile) {
    await store.updateProfile((p) => {
      p.cards = p.cards || {};
      if (Number(p.cards[offerCard.id] || 0) >= 2) p.cards[offerCard.id] -= 1;
    }, "group:tradeCreate");
    window.forceSyncHeaderFromStore?.();
  }

  if (isUsingLocalSandbox() || isTrialMode() || !db) {
    const sb = getSandboxRootForTrade();
    if (sb.groups[groupId]) {
      sb.groups[groupId].trades = sb.groups[groupId].trades || {};
      sb.groups[groupId].trades[tid] = tradeObj;
      saveSandboxRootForTrade(sb);
      notifySandboxChanged();
    }
  }
  return tradeObj;
}

export async function cancelTradeOffer(groupId, tradeId, db = getFirebaseDb()) {
  const actor = getActor();
  const store = window.UserStore;
  if (isUsingLocalSandbox() || isTrialMode() || !db) {
    const sb = getSandboxRootForTrade();
    const tr = sb.groups[groupId]?.trades?.[tradeId];
    if (!tr || tr.status !== "open" || tr.fromUid !== actor.uid) throw new Error("無法取消此掛單");
    tr.status = "cancelled";
    saveSandboxRootForTrade(sb);
    if (store?.updateProfile) {
      await store.updateProfile((p) => {
        p.cards = p.cards || {};
        p.cards[tr.offerCardId] = Number(p.cards[tr.offerCardId] || 0) + 1;
      }, "group:tradeCancel");
      window.forceSyncHeaderFromStore?.();
    }
    notifySandboxChanged();
  }
}

export async function acceptTradeOffer(groupId, tradeId, myCard, db = getFirebaseDb()) {
  const actor = getActor();
  const store = window.UserStore;
  if (!myCard?.id) throw new Error("請選擇要拿來交換的重複卡牌");
  if (Number(actor.cards?.[myCard.id] || 0) < 2) {
    throw new Error(`「${myCard.name}」至少須持有 2 張以上才能用來交換喔！`);
  }

  if (isUsingLocalSandbox() || isTrialMode() || !db) {
    const sb = getSandboxRootForTrade();
    const tr = sb.groups[groupId]?.trades?.[tradeId];
    if (!tr || tr.status !== "open") throw new Error("此交換單已完成或已取消");
    tr.status = "completed";
    tr.toUid = actor.uid;
    tr.toName = actor.name;
    tr.deliveredCardId = myCard.id;
    tr.deliveredCardName = myCard.name || myCard.id;
    tr.completedAt = Date.now();
    saveSandboxRootForTrade(sb);

    if (store?.updateProfile) {
      await store.updateProfile((p) => {
        p.cards = p.cards || {};
        if (Number(p.cards[myCard.id] || 0) >= 2) p.cards[myCard.id] -= 1;
        p.cards[tr.offerCardId] = Number(p.cards[tr.offerCardId] || 0) + 1;
      }, "group:tradeAccept");
      window.forceSyncHeaderFromStore?.();
    }

    await pushGroupFeed(groupId, {
      type: "trade_done",
      actorUid: actor.uid,
      actorName: actor.name,
      payload: {
        partnerName: tr.fromName,
        deliveredCardName: myCard.name || myCard.id,
        offerCardName: tr.offerCardName
      }
    }, db);
    notifySandboxChanged();
    return tr;
  }
}
