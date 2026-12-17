import { describe, expect, it } from "vitest";
import { confirmationCandidate, resolveIdentity } from "./identity";

describe("ログインしたアカウントの識別", () => {
  it.each(["/second", "https://x.com/second?lang=ja", "/second/#profile"])(
    "プロフィールリンク %s を正規化する",
    (link) => {
      expect(resolveIdentity({ link })).toBe("second");
    },
  );
  it("形式が異なるリンクがあってもアカウント切替ボタンを確認する", () => {
    expect(resolveIdentity({ link: "/i/user/123", text: "表示名\n@other_1" })).toBe("other_1");
    expect(resolveIdentity({ link: "/home", label: "アカウント（@other_1）" })).toBe("other_1");
  });
  it("アイコンのみの表示と本人のプロフィール画面に対応する", () => {
    expect(resolveIdentity({ avatar: "UserAvatar-Container-other_1" })).toBe("other_1");
    expect(resolveIdentity({ alt: "@other_1" })).toBe("other_1");
    expect(resolveIdentity({ alt: "アカウント (@other_1)" })).toBe("other_1");
    expect(resolveIdentity({ own: "https://x.com/other_1" })).toBe("other_1");
  });
  it("確認候補はプロフィールに限定し、タイトルとURLの矛盾は拒否する", () => {
    expect(confirmationCandidate("https://x.com/example", "Example (@another) / X")).toBeUndefined();
    expect(confirmationCandidate("https://x.com/home", "Example (@another) / X")).toBeUndefined();
    expect(confirmationCandidate("https://x.com/i/user/123", "Example (@example) / X")).toBe("example");
    expect(confirmationCandidate("https://x.com/example", "")).toBe("example");
  });
  it("無関係なリンクやIDの一部は採用しない", () => {
    for (const link of ["https://example.com/other", "/i/user/12", "/home", "/login", "/user/status/123"])
      expect(resolveIdentity({ link })).toBeUndefined();
    expect(resolveIdentity({ text: "@this_name_is_too_long" })).toBeUndefined();
  });
});
