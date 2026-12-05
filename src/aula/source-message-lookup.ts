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
  const isDeadlineCard =
    !action.date ||
    action.type === "svarfrist" ||
    action.type === "betaling" ||
    (action as { milestoneRole?: string }).milestoneRole === "deadline";
  const focusDate = isDeadlineCard
    ? (action.deadline ?? action.date)
    : (action.date ?? action.deadline);
  return view
    ? {
        ...view,
        focusQuote,
        focusTitle: action.title,
        focusDate,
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
  const { children: kids, attachmentTextCache: attCache } = state;
  const toPost = (
    p: SourceLookupState["posts"][number],
    by: "source_map" | "quote_match",
  ) => buildPostView(p, kids, by, currentSelectedChild, attCache);
  const toThread = (
    t: SourceLookupState["threads"][number],
    by: "source_map" | "quote_match",
  ) =>
    buildThreadView(t, kids, by, currentSelectedChild, fallbackQuote, attCache);
  const toUge = (
    u: SourceLookupState["ugeplaner"][number],
    by: "source_map" | "quote_match",
  ) => buildUgeplanView(u, kids, by, currentSelectedChild);

  if (srcKey?.startsWith("th:")) {
    const th = state.threads.find((t) => t.threadId === srcKey.slice(3));
    if (th) return toThread(th, "source_map");
  }
  if (srcKey?.startsWith("post:")) {
    const post = state.posts.find((p) => p.postId === srcKey.slice(5));
    if (post) return toPost(post, "source_map");
  }
  if (srcKey?.startsWith("uge:")) {
    const doc = state.ugeplaner.find((u) => u.id === srcKey.slice(4));
    if (doc) return toUge(doc, "source_map");
  }

  if (action.source === "timetable" || action.source === "calendar") {
    return null;
  }

  if (action.source === "photo") {
    const quoteNorm = normSourceText(action.quote);
    const postFromOcr =
      quoteNorm.length >= 12
        ? state.posts.find((p) =>
            p.attachments.some((att) =>
              normSourceText(att.ocrText ?? attCache?.[att.id] ?? "").includes(
                quoteNorm.slice(0, 48),
              ),
            ),
          )
        : undefined;
    if (postFromOcr) return toPost(postFromOcr, "quote_match");
    const savedBody = normalizeSourceBodyText(action.quote);
    if (!savedBody) return null;
    return {
      kind: "post",
      sourceKey: `photo:${action.id}`,
      title: normalizeSourceBodyText(action.title) || action.title,
      senderOrAuthor: "Indscannet papirseddel",
      childName: action.child,
      cohortBadges: ["Papirseddel"],
      publishedAt: null,
      bodyText: savedBody,
      attachments: [],
      googleDocLinks: extractGoogleDocLinks(savedBody),
      aulaTarget: null,
      matchedBy: "quote_match",
    };
  }

  let best: { score: number; view: SourceMessageView } | null = null;
  if (action.source === "post") {
    for (const post of state.posts) {
      const ocr = post.attachments
        .map((a) => a.ocrText ?? attCache?.[a.id] ?? "")
        .join("\n");
      const score = scoreTextMatch(
        `${post.title}\n${post.bodyText}\n${ocr}`,
        post.childName,
        action,
      );
      if (score > (best?.score ?? 0))
        best = { score, view: toPost(post, "quote_match") };
    }
    return best?.view ?? null;
  }

  for (const th of state.threads) {
    const score = scoreTextMatch(
      `${th.subject}\n${th.bodyText}`,
      th.childName,
      action,
    );
    if (score > (best?.score ?? 0))
      best = { score, view: toThread(th, "quote_match") };
  }
  for (const doc of state.ugeplaner) {
    const score = scoreTextMatch(doc.plainText, doc.childName, action);
    if (score > (best?.score ?? 0))
      best = { score, view: toUge(doc, "quote_match") };
  }
  return best?.view ?? null;
}
