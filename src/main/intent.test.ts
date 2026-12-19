import { describe, expect, it } from "vitest";
import { bodyDifference, intentURL, sample, summary } from "./intent";

describe("投稿画面の診断", () => {
  it.each([
    [sample, ""],
    [sample.replace(" ", ""), "空白差"],
    [sample.replace(" ", "\u00a0"), "改行禁止スペース"],
    [sample.replace(" ", "\u200b "), "不可視文字"],
    [sample.replace("🙂", "🙂🙂"), "絵文字重複"],
    [sample.replace("診", "検"), "先頭から6文字目に差"],
    [sample.replace("\n", "\r\n"), "改行差"],
    [`${sample} `, "前後の空白・改行"],
  ])("固定文との差を分類する（%#）", (value, expected) => {
    expect(bodyDifference(value, sample)).toBe(expected);
  });
  it("固定本文の改行、絵文字、URLを単一のパラメーターとして渡す", () => {
    const url = new URL(intentURL());
    expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
    expect([...url.searchParams]).toEqual([["text", sample]]);
  });
  it("ハンドルの大文字小文字を区別せず照合する", () => {
    expect(summary("demo", { link: "/Demo" }, "client-web", true)).toBe(
      "client-web ／ アカウント 一致 ／ 本文 一致",
    );
  });
  it("不一致でも識別情報を表示しない", () => {
    expect(summary("demo", { link: "/other" }, "x-web", false)).toBe(
      "x-web ／ アカウント 不一致 ／ 本文 不一致",
    );
  });
  it("検出不能と不一致を区別する", () => {
    expect(summary("demo", {}, "種類不明", null)).toContain("判定不能 ／ 入力欄を検出できません");
  });
});
