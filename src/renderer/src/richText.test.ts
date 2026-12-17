import { describe, expect, it } from "vitest";
import {
  decodeUrlForDisplay,
  formatUrlDisplay,
  formatUrlTooltip,
  tokenizeRichText,
  truncatePostText,
} from "./richText";

describe("formatUrlDisplay と formatUrlTooltip", () => {
  it("https:// は省略し、http:// は維持する", () => {
    expect(formatUrlDisplay("https://example.com")).toBe("example.com");
    expect(formatUrlDisplay("HTTPS://example.com/path")).toBe("example.com/path");
    expect(formatUrlDisplay("http://example.com")).toBe("http://example.com");
    expect(formatUrlDisplay("HTTP://example.com/path")).toBe("HTTP://example.com/path");
  });

  it("www. は残し、パスなしのルート末尾スラッシュのみ省略する", () => {
    expect(formatUrlDisplay("https://www.example.com/")).toBe("www.example.com");
    expect(formatUrlDisplay("http://www.example.com/")).toBe("http://www.example.com");
    expect(formatUrlDisplay("https://example.com:8080/")).toBe("example.com:8080");
    expect(formatUrlDisplay("https://example.com/dir/")).toBe("example.com/dir/");
    expect(formatUrlDisplay("https://example.com/?q=1")).toBe("example.com/?q=1");
  });

  it("30文字を超える URL を先頭29文字 + … で末尾省略する", () => {
    const exact30 = "https://example.com/123456789012345678"; // example.com/123456789012345678 (30文字)
    expect(formatUrlDisplay(exact30)).toBe("example.com/123456789012345678");
    expect(Array.from(formatUrlDisplay(exact30)).length).toBe(30);

    const over30 = "https://example.com/articles/2026/04/long-article-slug";
    const formatted = formatUrlDisplay(over30);
    expect(formatted).toBe("example.com/articles/2026/04/…");
    expect(Array.from(formatted).length).toBe(30);

    // http:// も文字数に含めて30文字上限で省略する
    const httpLong = "http://example.com/articles/2026/04/long-article-slug";
    const httpFormatted = formatUrlDisplay(httpLong);
    expect(httpFormatted).toBe("http://example.com/articles/2…");
    expect(Array.from(httpFormatted).length).toBe(30);

    // リンクプレビュー枠向け（maxLength: Infinity）では文字数で切らない
    expect(formatUrlDisplay(over30, { maxLength: Number.POSITIVE_INFINITY })).toBe(
      "example.com/articles/2026/04/long-article-slug",
    );
  });

  it("パーセントエンコードされた日本語を表示用にデコードし、不正エスケープや空白は維持する", () => {
    const wiki = "https://ja.wikipedia.org/wiki/%E3%82%B3%E3%83%BC%E3%83%92%E3%83%BC";
    expect(formatUrlDisplay(wiki)).toBe("ja.wikipedia.org/wiki/コーヒー");
    expect(formatUrlTooltip(wiki)).toBe("https://ja.wikipedia.org/wiki/コーヒー");

    // 予約文字・空白・不正な % シーケンスは安全に保持する
    expect(decodeUrlForDisplay("https://example.com/a%2Fb%20c/%E0%A4%A/%E3%81%82")).toBe(
      "https://example.com/a%2Fb%20c/%E0%A4%A/あ",
    );
  });

  it("ツールチップ用文字列はスキームや末尾を省略しないフルURLを返す", () => {
    const longUrl = "https://example.com/articles/2026/04/ergonomic-keyboard-layout-comparison?ref=flow&tab=overview";
    expect(formatUrlTooltip(longUrl)).toBe(longUrl);
    expect(formatUrlTooltip("https://example.com/")).toBe("https://example.com/");
    expect(formatUrlTooltip("http://example.com/")).toBe("http://example.com/");
  });
});

describe("tokenizeRichText", () => {
  it("URL 末尾の句読点や対応外の閉じ括弧を除外する", () => {
    expect(tokenizeRichText("確認: https://example.com/。感想はこちら")).toEqual([
      { kind: "text", value: "確認: " },
      { kind: "url", url: "https://example.com/" },
      { kind: "text", value: "。感想はこちら" },
    ]);

    expect(tokenizeRichText("詳細（https://example.org/a/b）と(https://example.net/c)")).toEqual([
      { kind: "text", value: "詳細（" },
      { kind: "url", url: "https://example.org/a/b" },
      { kind: "text", value: "）と(" },
      { kind: "url", url: "https://example.net/c" },
      { kind: "text", value: ")" },
    ]);
  });

  it("Wikipedia のように URL 内で対応が取れている括弧は保持する", () => {
    expect(
      tokenizeRichText("参考 https://en.wikipedia.org/wiki/Rust_(programming_language)."),
    ).toEqual([
      { kind: "text", value: "参考 " },
      { kind: "url", url: "https://en.wikipedia.org/wiki/Rust_(programming_language)" },
      { kind: "text", value: "." },
    ]);
  });

  it("メンション・ハッシュタグ・URL を混在した本文を正しく分割する", () => {
    expect(tokenizeRichText("@aoi #散歩 https://example.com/path?a=1")).toEqual([
      { kind: "mention", value: "@aoi", user: "aoi" },
      { kind: "text", value: " " },
      { kind: "hashtag", value: "#散歩" },
      { kind: "text", value: " " },
      { kind: "url", url: "https://example.com/path?a=1" },
    ]);
  });
});

describe("truncatePostText", () => {
  it("300文字以内ならそのまま返し、超過時は300文字で折りたたむ", () => {
    expect(truncatePostText("短い本文", 300)).toEqual({ text: "短い本文", truncated: false });
    const plain = "あ".repeat(320);
    const res = truncatePostText(plain, 300);
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBe(300);
  });

  it("300文字境界が URL の途中にかかる場合はその URL の末尾まで含めて分断しない", () => {
    const prefix = "あ".repeat(290);
    const url = "https://example.com/articles/2026/04/very-long-slug-that-crosses-300";
    const suffix = " 続きの文章";
    const full = `${prefix}${url}${suffix}`;

    const res = truncatePostText(full, 300);
    expect(res.truncated).toBe(true);
    expect(res.text).toBe(`${prefix}${url}`);
    expect(tokenizeRichText(res.text)).toEqual([
      { kind: "text", value: prefix },
      { kind: "url", url },
    ]);
  });

  it("URL 末尾まで含めた結果が本文末尾に達した場合は折りたたみ不要になる", () => {
    const prefix = "あ".repeat(290);
    const url = "https://example.com/articles/2026/04/ends-after-300";
    const res = truncatePostText(`${prefix}${url}`, 300);
    expect(res).toEqual({ text: `${prefix}${url}`, truncated: false });
  });
});
