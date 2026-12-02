import type { ExtractedAction } from "skole-parser";
import type { AulaPostItem, LunchMenuNote } from "../types.ts";
import { extractGoogleDocLinks } from "./aula-text-utils.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";
import {
  buildPostView,
  buildThreadView,
  buildUgeplanView,
  normalizeSourceBodyText,
  normSourceText,
  type SourceLookupState,
  type SourceMessageView,
} from "./source-message-types.ts";

export {
  type AulaFocusRequest,
  type AulaJumpTarget,
  buildAulaJumpTarget,
  fetchLiveThreadExpansion,
  formatAttachmentLabel,
  formatDanishTimestamp,
  normalizeSourceBodyText,
  resolveJumpTargetForSelection,
  type SourceLookupState,
  type SourceMessageKind,
  type SourceMessageView,
} from "./source-message-types.ts";

export const SOURCE_KIND_BADGE = {
  thread: {
    label: "Aula-besked",
    style: "bg-brand-tint text-brand-tint-ink border border-brand-border",
  },
  post: {
    label: "Aula-opslag",
    style: "bg-pine-soft text-pine-soft-ink border border-pine-border",
  },
  ugeplan: {
    label: "Ugeplan",
    style: "bg-ok-tint text-ok-ink border border-pine-border",
  },
  menu_note: {
    label: "Madplan",
    style: "bg-ochre-tint text-ochre-ink border border-ochre-border",
  },
} as const;

/** Resolves a LunchMenuNote card on Overblik to its full Aula post/thread or menu fallback. */
export function resolveLunchMenuSource(
  state: Pick<
    SourceLookupState,
    "posts" | "threads" | "children" | "attachmentTextCache"
  >,
  menu: LunchMenuNote,
  currentSelectedChild = "ALL",
): SourceMessageView {
  if (menu.postId) {
    const byId = state.posts.find((p) => p.postId === menu.postId);
    if (byId) {
      return buildPostView(
        byId,
        state.children,
        "id",
        currentSelectedChild,
        state.attachmentTextCache,
      );
    }
  }
  if (menu.threadId) {
    const byId = state.threads.find((t) => t.threadId === menu.threadId);
    if (byId) {
      return buildThreadView(
        byId,
        state.children,
        "id",
        currentSelectedChild,
        menu.summary,
        state.attachmentTextCache,
      );
    }
  }

  const menuTitleNorm = normSourceText(menu.title);
  const menuInstNorm = normSourceText(menu.institution);
  const menuSumNorm = normSourceText(menu.summary.slice(0, 40));

  let bestPost: AulaPostItem | null = null;
  let bestScore = 0;
  for (const post of state.posts) {
    let score = 0;
    const postTitleNorm = normSourceText(post.title);
    if (postTitleNorm && postTitleNorm === menuTitleNorm) score += 5;
    if (menu.publishedAt && post.publishedAt === menu.publishedAt) score += 4;
    if (post.isMenu) score += 2;
    if (
      menuInstNorm &&
      menuInstNorm !== "skole/sfo" &&
      menuInstNorm !== "aula" &&
      normSourceText(post.institution) === menuInstNorm
    ) {
      score += 2;
    }
    if (
      menuSumNorm.length >= 10 &&
      normSourceText(post.bodyText).includes(menuSumNorm)
    ) {
      score += 3;
    }
    if (score >= 5 && score > bestScore) {
      bestScore = score;
      bestPost = post;
    }
  }
  if (bestPost) {
    return buildPostView(
      bestPost,
      state.children,
      "menu_match",
      currentSelectedChild,
      state.attachmentTextCache,
    );
  }

  const matchedThread = state.threads.find(
    (t) =>
      normSourceText(t.subject) === menuTitleNorm &&
      (t.isMenu || (menu.publishedAt && t.publishedAt === menu.publishedAt)),
  );
  if (matchedThread) {
    return buildThreadView(
      matchedThread,
      state.children,
      "menu_match",
      currentSelectedChild,
      menu.summary,
      state.attachmentTextCache,
    );
  }

  return {
    kind: "menu_note",
    sourceKey: `menu:${menu.title}|${menu.publishedAt}`,
    title: normalizeSourceBodyText(menu.title) || menu.title,
    senderOrAuthor: menu.institution || "Aula",
    institution: menu.institution || undefined,
    childName: menu.childName,
    cohortBadges: [],
    publishedAt: menu.publishedAt || null,
    bodyText: normalizeSourceBodyText(menu.summary),
    attachments: [],
    googleDocLinks: extractGoogleDocLinks(menu.summary),
    aulaTarget: null,
    matchedBy: "menu_fallback",
  };
}

function resolveCachedActionQuote(
  cache: Record<string, ExtractedAction[]> | undefined,
  action: ExtractedAction,
): string | undefined {
  if (!cache) return action.quote || undefined;
  const titleNorm = normSourceText(action.title);
  for (const list of Object.values(cache)) {
    for (const cached of list) {
      if (
        cached.id === action.id ||
        (titleNorm &&
          normSourceText(cached.title) === titleNorm &&
          cached.source === action.source)
      ) {
        if (cached.quote.trim().length > action.quote.trim().length) {
          return cached.quote;
        }
      }
    }
  }
  return action.quote || undefined;
}

function scoreTextMatch(
  haystackRaw: string,
  itemChild: string | undefined,
  action: ExtractedAction,
): number {
  if (
    action.child &&
    itemChild &&
    !doesChildFilterMatch(itemChild, action.child, false)
  ) {
    return 0;
  }
  const haystack = normSourceText(haystackRaw);
  if (!haystack) return 0;
  const quoteNorm = normSourceText(action.quote);
  if (quoteNorm.length >= 10 && haystack.includes(quoteNorm)) {
    return 100 + (itemChild && action.child ? 10 : 0);
  }
  const snippet = quoteNorm.slice(0, 48).trim();
  if (snippet.length >= 16 && haystack.includes(snippet)) {
    return 80 + (itemChild && action.child ? 10 : 0);
  }
  const tokens = normSourceText(`${action.title} ${action.quote}`)
    .split(" ")
    .filter((w) => w.length >= 4);
  const uniq = [...new Set(tokens)];
  if (uniq.length < 2) return 0;
  const hits = uniq.filter((t) => haystack.includes(t)).length;
  const ratio = hits / uniq.length;
  if (hits >= 3 && ratio >= 0.6) {
    return 40 + hits * 3 + (itemChild && action.child ? 10 : 0);
  }
  if (uniq.length === 2 && hits === 2 && itemChild && action.child) {
    return 35;
  }
  return 0;
}

/** Resolves an ActionCard or suppressed item to its backing Aula thread, post, or ugeplan. */
export function resolveActionSource(
  state: SourceLookupState,
  action: ExtractedAction,
  currentSelectedChild = "ALL",
): SourceMessageView | null {
  const focusQuote =
    resolveCachedActionQuote(state.chunkActionCache, action) ??
    (action.quote || undefined);
  const view = resolveActionSourceView(
    state,
    action,
    currentSelectedChild,
    focusQuote,
  );
  return view
    ? {
        ...view,
        focusQuote,
        focusTitle: action.title,
        focusDate: action.date,
      }
    : null;
}

function resolveActionSourceView(
  state: SourceLookupState,
  action: ExtractedAction,
  currentSelectedChild: string,
  fallbackQuote: string | undefined,
): SourceMessageView | null {
  const srcKey = state.actionSourceMap?.[action.id];

  if (srcKey?.startsWith("th:")) {
    const th = state.threads.find((t) => t.threadId === srcKey.slice(3));
    if (th) {
      return buildThreadView(
        th,
        state.children,
        "source_map",
        currentSelectedChild,
        fallbackQuote,
        state.attachmentTextCache,
      );
    }
  }
  if (srcKey?.startsWith("post:")) {
    const post = state.posts.find((p) => p.postId === srcKey.slice(5));
    if (post) {
      return buildPostView(
        post,
        state.children,
        "source_map",
        currentSelectedChild,
        state.attachmentTextCache,
      );
    }
  }
  if (srcKey?.startsWith("uge:")) {
    const doc = state.ugeplaner.find((u) => u.id === srcKey.slice(4));
    if (doc) {
      return buildUgeplanView(
        doc,
        state.children,
        "source_map",
        currentSelectedChild,
      );
    }
  }

  if (action.source === "timetable" || action.source === "calendar") {
    return null;
  }

  if (action.source === "photo") {
    const quoteNorm = normSourceText(action.quote);
    if (quoteNorm.length < 12) return null;
    const postFromOcr = state.posts.find((p) =>
      p.attachments.some((att) => {
        const ocr = att.ocrText ?? state.attachmentTextCache?.[att.id] ?? "";
        return normSourceText(ocr).includes(quoteNorm.slice(0, 48));
      }),
    );
    return postFromOcr
      ? buildPostView(
          postFromOcr,
          state.children,
          "quote_match",
          currentSelectedChild,
          state.attachmentTextCache,
        )
      : null;
  }

  let best: { score: number; view: SourceMessageView } | null = null;
  if (action.source === "post") {
    for (const post of state.posts) {
      const ocrJoined = post.attachments
        .map((a) => a.ocrText ?? state.attachmentTextCache?.[a.id] ?? "")
        .join("\n");
      const score = scoreTextMatch(
        `${post.title}\n${post.bodyText}\n${ocrJoined}`,
        post.childName,
        action,
      );
      if (score > (best?.score ?? 0)) {
        best = {
          score,
          view: buildPostView(
            post,
            state.children,
            "quote_match",
            currentSelectedChild,
            state.attachmentTextCache,
          ),
        };
      }
    }
    return best?.view ?? null;
  }

  for (const th of state.threads) {
    const score = scoreTextMatch(
      `${th.subject}\n${th.bodyText}`,
      th.childName,
      action,
    );
    if (score > (best?.score ?? 0)) {
      best = {
        score,
        view: buildThreadView(
          th,
          state.children,
          "quote_match",
          currentSelectedChild,
          fallbackQuote,
          state.attachmentTextCache,
        ),
      };
    }
  }
  for (const doc of state.ugeplaner) {
    const score = scoreTextMatch(doc.plainText, doc.childName, action);
    if (score > (best?.score ?? 0)) {
      best = {
        score,
        view: buildUgeplanView(
          doc,
          state.children,
          "quote_match",
          currentSelectedChild,
        ),
      };
    }
  }
  return best?.view ?? null;
}
