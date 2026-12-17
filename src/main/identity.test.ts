import { describe, expect, it } from "vitest";
import { avatarKey, avatarURL, confirmationCandidate, preferredAvatarURLs, resolveAvatar, resolveIdentity } from "./identity";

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
  it("アカウントのアイコンURLを検証しサイズ違いを同一視する", () => {
    const normal = "https://pbs.twimg.com/profile_images/123/abc_normal.jpg";
    const bigger = "https://pbs.twimg.com/profile_images/123/abc_400x400.jpg";
    const changed = "https://pbs.twimg.com/profile_images/456/xyz_normal.jpg";
    const fallback = "https://abs.twimg.com/sticky/default_profile_images/default_profile_normal.png";
    expect(resolveAvatar({ avatarUrl: normal })).toBe(normal);
    expect(avatarURL(fallback)).toBe(fallback);
    expect(avatarURL("https://pbs.twimg.com/media/123.jpg")).toBeUndefined();
    expect(avatarURL("https://example.com/profile_images/123/a.jpg")).toBeUndefined();
    expect(avatarURL("http://pbs.twimg.com/profile_images/123/a.jpg")).toBeUndefined();
    expect(avatarKey(normal)).toBe(avatarKey(bigger));
    expect(avatarKey(normal)).not.toBe(avatarKey(changed));
    expect(preferredAvatarURLs(normal)).toEqual([
      "https://pbs.twimg.com/profile_images/123/abc_200x200.jpg",
      normal,
    ]);
  });
});
