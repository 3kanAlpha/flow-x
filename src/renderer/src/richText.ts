export type RichToken =
  | { kind: "text"; value: string }
  | { kind: "url"; url: string }
  | { kind: "mention"; value: string; user: string }
  | { kind: "hashtag"; value: string };

export const DEFAULT_URL_MAX_LENGTH = 30;

const TOKEN_PATTERN =
  /https?:\/\/[^\s<>"'`\u3000。、．，！？「」『』【】〔〕〈〉《》（）]+|@[\w]+|#[\p{L}\p{N}_]+/gu;
const TRAILING_PUNCTUATION = new Set([
  "。",
  "、",
  "．",
  "，",
  "！",
  "？",
  "：",
  "；",
  "・",
  ".",
  ",",
  "!",
  "?",
  ";",
  ":",
  "'",
  '"',
]);
const BRACKET_PAIRS: ReadonlyMap<string, string> = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
  ["）", "（"],
  ["」", "「"],
  ["』", "『"],
  ["】", "【"],
  ["〕", "〔"],
  ["〉", "〈"],
  ["》", "《"],
]);

function countChar(text: string, target: string) {
  let count = 0;
  for (const ch of text) {
    if (ch === target) count++;
  }
  return count;
}

// URL 末尾に隣接する句読点や、URL 内で対応する開き括弧を持たない閉じ括弧を除外する。
function splitUrlTrailing(raw: string): { url: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (TRAILING_PUNCTUATION.has(ch)) {
      end--;
      continue;
    }
    const open = BRACKET_PAIRS.get(ch);
    if (open) {
      const candidate = raw.slice(0, end);
      if (countChar(candidate, ch) > countChar(candidate, open)) {
        end--;
        continue;
      }
    }
    break;
  }
  const url = raw.slice(0, end);
  if (/^https?:\/\/$/i.test(url)) return { url: "", trailing: raw };
  return { url, trailing: raw.slice(end) };
}

function appendText(tokens: RichToken[], value: string) {
  if (!value) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === "text") last.value += value;
  else tokens.push({ kind: "text", value });
}

type PositionedToken = RichToken & { start: number; end: number };

function scanRichText(text: string): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const index = match.index ?? 0;
    const raw = match[0];
    if (index > cursor) {
      tokens.push({ kind: "text", value: text.slice(cursor, index), start: cursor, end: index });
    }
    if (/^https?:\/\//i.test(raw)) {
      const { url, trailing } = splitUrlTrailing(raw);
      if (url) {
        const urlEnd = index + url.length;
        tokens.push({ kind: "url", url, start: index, end: urlEnd });
        if (trailing) {
          tokens.push({ kind: "text", value: trailing, start: urlEnd, end: index + raw.length });
        }
      } else {
        tokens.push({ kind: "text", value: raw, start: index, end: index + raw.length });
      }
    } else if (raw.startsWith("@")) {
      tokens.push({ kind: "mention", value: raw, user: raw.slice(1), start: index, end: index + raw.length });
    } else {
      tokens.push({ kind: "hashtag", value: raw, start: index, end: index + raw.length });
    }
    cursor = index + raw.length;
  }
  if (cursor < text.length) {
    tokens.push({ kind: "text", value: text.slice(cursor), start: cursor, end: text.length });
  }
  return tokens;
}

export function tokenizeRichText(text: string): RichToken[] {
  const tokens: RichToken[] = [];
  for (const token of scanRichText(text)) {
    if (token.kind === "text") appendText(tokens, token.value);
    else if (token.kind === "url") tokens.push({ kind: "url", url: token.url });
    else if (token.kind === "mention") tokens.push({ kind: "mention", value: token.value, user: token.user });
    else tokens.push({ kind: "hashtag", value: token.value });
  }
  return tokens;
}

// パーセントエンコードされた UTF-8 を表示用に安全にデコードする。
// 予約文字のエンコード・空白・制御文字・不正なエスケープは元のまま維持する。
export function decodeUrlForDisplay(rawUrl: string): string {
  return rawUrl.replace(/(?:%[0-9A-Fa-f]{2})+/g, (segment) => {
    try {
      const decoded = decodeURI(segment);
      for (const ch of decoded) {
        const code = ch.charCodeAt(0);
        if (code <= 0x20 || code === 0x7f || /\s/.test(ch)) return segment;
      }
      return decoded;
    } catch {
      return segment;
    }
  });
}

export function formatUrlTooltip(rawUrl: string): string {
  return decodeUrlForDisplay(rawUrl);
}

export function formatUrlDisplay(rawUrl: string, options?: { maxLength?: number }): string {
  const maxLength = options?.maxLength ?? DEFAULT_URL_MAX_LENGTH;
  const decoded = decodeUrlForDisplay(rawUrl);
  const httpsMatch = /^https:\/\//i.exec(decoded);
  const httpMatch = !httpsMatch ? /^http:\/\//i.exec(decoded) : null;
  const scheme = httpMatch ? httpMatch[0] : "";
  let rest = httpsMatch ? decoded.slice(httpsMatch[0].length) : httpMatch ? decoded.slice(httpMatch[0].length) : decoded;
  if (/^[^\s/?#]+\/$/.test(rest)) {
    rest = rest.slice(0, -1);
  }
  const formatted = `${scheme}${rest}`;
  if (!Number.isFinite(maxLength) || maxLength <= 0) return formatted;
  const chars = Array.from(formatted);
  if (chars.length <= maxLength) return formatted;
  if (maxLength === 1) return "…";
  return `${chars.slice(0, maxLength - 1).join("")}…`;
}

// 本文を折りたたむ際、境界が URL の途中にかかる場合はその URL の末尾まで含めて分断を防ぐ。
export function truncatePostText(text: string, limit = 300): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  let cut = limit;
  for (const token of scanRichText(text)) {
    if (token.kind === "url" && token.start < cut && token.end > cut) {
      cut = token.end;
      break;
    }
  }
  if (cut < text.length) {
    const code = text.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut++;
  }
  if (cut >= text.length) return { text, truncated: false };
  return { text: text.slice(0, cut), truncated: true };
}
