import { readIdentity, resolveIdentity } from "./identity";

export const sample = "Flow 診断用（投稿しないでください）🙂\nhttps://example.com/?a=1&b=2";
export function intentURL(manual = false) {
  const url = new URL("https://x.com/intent/tweet");
  if (!manual) url.searchParams.set("text", sample);
  return url.href.replaceAll("+", "%20");
}

export function composeURL(draft: string) {
  return intentURL(true) + (draft ? `?text=${encodeURIComponent(draft)}` : "");
}

export function summary(
  expected: string,
  hints: Parameters<typeof resolveIdentity>[0],
  client: string,
  body: boolean | null,
  equivalent = false,
) {
  const actual = resolveIdentity(hints);
  const identity = !actual ? "判定不能" : actual.toLowerCase() === expected.toLowerCase() ? "一致" : "不一致";
  return [
    client,
    `アカウント ${identity}`,
    body === null ? "入力欄を検出できません" : `本文 ${body ? "一致" : equivalent ? "実質一致" : "不一致"}`,
  ].join(" ／ ");
}

const inspectPage = `(() => {
  const scripts = Array.from(document.scripts, s => s.src);
  for (const resource of performance.getEntriesByType("resource")) {
    if (resource.initiatorType === "script" && resource.name.startsWith("https://abs.twimg.com/")) scripts.push(resource.name);
  }
  const modern = scripts.some(s => s.includes('/x-web/')) || !!document.querySelector('script#_R_');
  const classic = scripts.some(s => s.includes('/client-web/'));
  const client = modern && classic ? '両方検出' : modern ? 'x-web' : classic ? 'client-web' : '種類不明';
  return { hints: ${readIdentity}, client };
})()`;

export const inspectHome = inspectPage;

// 分離したページ内で実行するため外部変数を参照しない。本文や差分文字は返さない。
export function bodyDifference(value: string, expected: string) {
  if (!value) return "空欄";
  if (value === expected) return "";
  if (value.replaceAll("\u00a0", " ") === expected) return "改行禁止スペース";
  if (value.trim() === expected) return "前後の空白・改行";
  if (value.replace(/[\r\n]/g, "") === expected.replace(/\n/g, "")) return "改行差";
  if (value.replace(/[\u200b-\u200f\u2060\ufeff]/g, "") === expected) return "不可視文字";
  if (value.replace(/\s/g, "") === expected.replace(/\s/g, "")) return "空白差";
  if (value.normalize("NFC") === expected.normalize("NFC")) return "Unicode正規化差";
  if (value.replaceAll("🙂🙂", "🙂") === expected) return "絵文字重複";
  if (!value.includes("Flow")) return "冒頭なし";
  if (!value.includes("🙂")) return "絵文字差";
  if (!value.includes(expected.split("\n")[1])) return "URL差";
  if (value.startsWith(expected)) return "末尾に追加文字";
  const points = Array.from(value);
  const index = Array.from(expected).findIndex((char, i) => char !== points[i]);
  return `先頭から${index + 1}文字目に差`;
}

// 固定文の比較はページ内で完結させる。候補が複数ある場合は決めつけない。
export const findEditor = `
  const page = ${inspectPage};
  const dialog = document.querySelector('[role="dialog"]') ?? document;
  const editors = Array.from(dialog.querySelectorAll('[contenteditable="true"],[contenteditable="plaintext-only"],textarea'))
    .filter(el => el.checkVisibility({visibilityProperty:true}) && !el.closest('[aria-hidden="true"], [role="search"]'));
  const preferred = editors.filter(el => el.closest('[data-testid^="tweetTextarea_"]'));
  const candidates = preferred.length ? preferred : editors.filter(el => el.matches('[role="textbox"],textarea'));
  if (candidates.length !== 1) return {...page, body:null, detail: candidates.length ? '候補複数' : '候補なし'};
  const field = candidates[0];
`;
export const inspectManual = `(() => {
  ${findEditor}
  return {...page, body: false, detail: '入力欄あり'};
})()`;
export const inspectIntent = `(() => {
  ${findEditor}
  const expected = ${JSON.stringify(sample)};
  const copy = field.cloneNode(true);
  for (const img of copy.querySelectorAll('img[alt]')) img.replaceWith(img.alt);
  for (const br of copy.querySelectorAll('br')) br.replaceWith('\\n');
  const blocks = Array.from(copy.querySelectorAll('[data-block="true"]'));
  const value = field.value ?? (blocks.length ? blocks.map(b => b.textContent).join('\\n') : field.innerText);
  const kind = blocks.length ? 'ブロック' : field.tagName === 'TEXTAREA' ? 'テキスト欄' : '編集欄';
  const diff = (${bodyDifference.toString()})(value, expected);
  const fragments = blocks.map(b => Array.from(b.querySelectorAll('[data-text="true"]'), el => el.textContent));
  const exactFragments = blocks.length && fragments.every(row => row.length) &&
    fragments.map(row => row.join('')).join('\\n') === expected;
  const detail = !diff ? kind : kind + '・' + diff + (exactFragments ? '・本文要素一致' : '');
  return {...page, body: !diff, equivalent: !!diff && value.trim() === expected, detail};
})()`;
