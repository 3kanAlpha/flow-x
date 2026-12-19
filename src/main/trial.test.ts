import { expect, it } from "vitest";
import { intentURL, sample, summary, bodyDifference } from "./intent";
import { classifyNotice } from "./trial";

it("手動検証の投稿URLには本文もアカウントも含めない", () => {
  expect(intentURL(true)).toBe("https://x.com/intent/tweet");
});
it("前後の空白と改行だけは完全一致と区別する", () => {
  expect(bodyDifference(` ${sample}\n`, sample)).toBe("前後の空白・改行");
  expect(summary("demo", {}, "モック", false, true)).toContain("本文 実質一致");
  expect(summary("demo", {}, "モック", true)).toContain("本文 一致");
});
it.each([
  ["ポストを送信しました。 表示", "success"],
  ["Your post was sent. View", "success"],
  ["ポストを送信できませんでした", "failure"],
  ["Post discarded", "cancelled"],
  ["送信中", undefined],
  ["", undefined],
  ["「ポストを送信しました」と表示された", undefined],
])("通知だけで判別できない結果を推測しない（%#）", (text, state) => {
  expect(classifyNotice(text)).toBe(state);
});
