import { expect, it } from "vitest";
import {
  isAccountLabelLine,
  isTranslationMetaLine,
  normalizeNoticeText,
  notificationScript,
  parseDisplayTime,
  showOriginalScript,
  slicePostDetailVisible,
  stripVisibleMetaLines,
  visibleNotifications,
  visiblePosts,
  visibleScript,
} from "./visible";

const sample = {
  selected: "For you",
  links: 2,
  articles: 1,
  rows: [
    {
      id: "42",
      user: "example",
      name: "例",
      text: "投稿本文",
      time: "2026-01-01T00:00:00Z",
      photos: ["https://pbs.twimg.com/media/abc", "https://example.org/other"],
    },
  ],
};
it("投稿の識別と画像配信元を検査する", () => {
  const { posts, kind } = visiblePosts(sample);
  expect(kind).toBe("おすすめ");
  expect(posts).toMatchObject([
    {
      id: "42",
      user: "example",
      text: "投稿本文",
      visibleOnly: true,
      media: [{ url: "https://pbs.twimg.com/media/abc" }],
    },
  ]);
  expect(() => visiblePosts({ ...sample, rows: [{ ...sample.rows[0], id: "bad" }] })).toThrow();
});
it("未識別のタブをおすすめとして扱わない", () => {
  expect(visiblePosts({ ...sample, selected: "フォロー中" }).kind).toBe("フォロー中");
  expect(visiblePosts({ ...sample, selected: "" }).kind).toBeUndefined();
});
it("画面読み取りからピン留めフラグと引用投稿を構造化する", () => {
  const { posts } = visiblePosts({
    selected: "投稿",
    links: 2,
    articles: 1,
    rows: [
      {
        id: "200",
        user: "alice",
        name: "Alice",
        text: "自己引用コメント",
        time: "1時間",
        pinned: true,
        photos: [],
        quote: {
          id: "100",
          user: "alice",
          name: "Alice",
          text: "元の投稿本文",
          time: "10月22日",
          photos: [],
        },
      },
    ],
  });
  expect(posts).toMatchObject([
    {
      id: "200",
      pinned: true,
      text: "自己引用コメント",
      quote: { id: "100", user: "alice", text: "元の投稿本文" },
    },
  ]);
});
it("画面読み取りの外部URL埋め込みカードを検証し不正なURL・画像元を除外する", () => {
  const { posts } = visiblePosts({
    selected: "投稿",
    links: 2,
    articles: 2,
    rows: [
      {
        id: "301",
        user: "alice",
        name: "Alice",
        text: "修正しました",
        time: "8月28日",
        photos: [],
        card: {
          url: "https://t.co/github1",
          title: "Release Pre 0.5.0 (Hotfix) · example/repo",
          domain: "github.com",
          image: "https://pbs.twimg.com/card_img/123/a.jpg",
        },
      },
      {
        id: "302",
        user: "alice",
        name: "Alice",
        text: "不正なカード元を除外",
        time: "8月28日",
        photos: [],
        card: {
          url: "javascript:alert(1)",
          title: "危険リンク",
          image: "https://evil.example/a.jpg",
        },
      },
      {
        id: "303",
        user: "alice",
        name: "Alice",
        text: "画像元のみ不正",
        time: "8月28日",
        photos: [],
        card: {
          url: "https://example.org/page",
          title: "安全なリンク",
          domain: "example.org",
          image: "https://evil.example/a.jpg",
        },
      },
    ],
  });
  expect(posts).toMatchObject([
    {
      id: "301",
      text: "修正しました",
      card: {
        url: "https://t.co/github1",
        title: "Release Pre 0.5.0 (Hotfix) · example/repo",
        domain: "github.com",
        image: "https://pbs.twimg.com/card_img/123/a.jpg",
      },
    },
    {
      id: "302",
      text: "不正なカード元を除外",
      card: undefined,
    },
    {
      id: "303",
      text: "画像元のみ不正",
      card: {
        url: "https://example.org/page",
        title: "安全なリンク",
        domain: "example.org",
        image: undefined,
      },
    },
  ]);
});
it("画面上の日時表記をタイムスタンプに変換する", () => {
  const now = new Date(2026, 11, 17, 15, 0, 0).getTime();
  expect(parseDisplayTime("2026-01-01T00:00:00Z", now)).toBe(Date.parse("2026-01-01T00:00:00Z"));
  expect(parseDisplayTime("10月22日", now)).toBe(new Date(2026, 9, 22).getTime());
  expect(parseDisplayTime("12月25日", now)).toBe(new Date(2025, 11, 25).getTime());
  expect(parseDisplayTime("2025年10月22日", now)).toBe(new Date(2025, 9, 22).getTime());
  expect(parseDisplayTime("3時間", now)).toBe(now - 3 * 3600000);
  expect(parseDisplayTime("Oct 22", now)).toBe(new Date(2026, 9, 22).getTime());
});
it("通知画面から返信投稿とアクション通知を区別して変換する", () => {
  const now = new Date(2026, 11, 17, 15, 0, 0).getTime();
  const res = visibleNotifications(
    {
      empty: false,
      items: [
        {
          kind: "post",
          id: "99",
          user: "helper",
          name: "サポート",
          text: "返信本文",
          time: "10月22日",
          reply: "target_user",
          avatar: "https://pbs.twimg.com/profile_images/1.jpg",
          photos: [],
          stats: ["1", "–", "–", "–"],
        },
        {
          kind: "notice",
          text: "Alice\nさんと他6人にフォローされました·\n12月7日",
          time: "12月7日",
          avatars: [
            "https://pbs.twimg.com/profile_images/2.jpg",
            "https://pbs.twimg.com/profile_images/3.jpg",
            "https://evil.example/a.jpg",
          ],
          link: "https://x.com/target_user/status/50",
        },
        {
          kind: "notice",
          text: "外部URL付き通知",
          time: "",
          link: "https://evil.example/status/50",
        },
      ],
    },
    now,
  );
  expect(res.posts).toMatchObject([
    {
      id: "99",
      user: "helper",
      name: "サポート",
      reply: "target_user",
      text: "返信本文",
      time: new Date(2026, 9, 22).getTime(),
      avatar: "https://pbs.twimg.com/profile_images/1.jpg",
      stats: ["1", "–", "–", "–"],
    },
    {
      noticeOnly: true,
      text: "Aliceさんと他6人にフォローされました",
      time: new Date(2026, 11, 7).getTime(),
      avatar: "https://pbs.twimg.com/profile_images/2.jpg",
      avatars: ["https://pbs.twimg.com/profile_images/2.jpg", "https://pbs.twimg.com/profile_images/3.jpg"],
      link: "https://x.com/target_user/status/50",
    },
    {
      noticeOnly: true,
      text: "外部URL付き通知",
      link: undefined,
    },
  ]);
});
it("改行されたフォローやいいね通知の見出しを1文に繋げ重複日時を除く", () => {
  expect(normalizeNoticeText("Alice\nさんにフォローされました·\n15時間")).toBe("Aliceさんにフォローされました");
  expect(normalizeNoticeText("Alice\nさんと他6人にフォローされました·\n12月7日")).toBe(
    "Aliceさんと他6人にフォローされました",
  );
  expect(normalizeNoticeText("Alice\nさんがあなたのポストをいいねしました·\n3時間\n元ポスト本文")).toBe(
    "Aliceさんがあなたのポストをいいねしました\n元ポスト本文",
  );
  expect(normalizeNoticeText("Alice\nfollowed you\n·\n15h")).toBe("Alice followed you");
});
it("ポスト詳細の画面読み取りから親ポストと関連投稿を除き対象ポストと返信だけを取り出す", () => {
  const { posts, relatedIds } = visiblePosts({
    selected: "",
    links: 4,
    articles: 4,
    rows: [
      { id: "10", user: "parent_user", name: "親", text: "親ポスト", time: "2時間", photos: [] },
      {
        id: "20",
        user: "focal_user",
        name: "対象",
        text: "対象ポスト",
        time: "1時間",
        reply: "parent_user",
        photos: [],
      },
      {
        id: "30",
        user: "reply_user",
        name: "返信",
        text: "@focal_user @other_user 返信本文",
        time: "10分",
        reply: "focal_user",
        photos: [],
      },
      {
        id: "35",
        user: "advertiser",
        name: "広告主",
        text: "返信間に差し込まれた広告",
        time: "",
        ad: true,
        photos: [],
      },
      {
        id: "36",
        user: "reply_user_2",
        name: "返信2",
        text: "広告の後に続く返信",
        time: "8分",
        reply: "focal_user",
        photos: [],
      },
      {
        id: "40",
        user: "related_user",
        name: "関連",
        text: "関連する投稿",
        time: "5分",
        related: true,
        photos: [],
      },
    ],
  });
  expect(posts[1].reply).toBe("parent_user");
  expect(posts[2].reply).toBe("focal_user");
  expect(posts[2].text).toBe("@other_user 返信本文");
  const sliced = slicePostDetailVisible(posts, "20", relatedIds);
  expect(sliced.hasFocal).toBe(true);
  expect(sliced.posts.map((p) => p.id)).toEqual(["20", "30", "36"]);
  expect(slicePostDetailVisible(posts, "999", relatedIds)).toEqual({ posts: [], hasFocal: false });
  // 対象ポスト自身が広告であっても対象ポスト自体は維持する
  const focalAd = slicePostDetailVisible(
    posts.map((p) => (p.id === "20" ? { ...p, ad: true } : p)),
    "20",
    relatedIds,
  );
  expect(focalAd.posts.map((p) => p.id)).toEqual(["20", "30", "36"]);
});

it("アカウントラベルや自動翻訳UIの表記を識別し、本文から除去して通常の文章は保持する", () => {
  // ブラウザ側スクリプトが構文エラーなく生成されていることを検証する。
  expect(() => new Function(showOriginalScript)).not.toThrow();
  expect(() => new Function(visibleScript)).not.toThrow();
  expect(() => new Function(notificationScript)).not.toThrow();

  for (const label of [
    "パロディアカウント",
    "パロディ アカウント",
    "解説アカウント",
    "コメンタリーアカウント",
    "ファンアカウント",
    "パロディ、解説、ファンアカウント",
    "自動化されたアカウント",
    "自動化アカウント",
    "自動アカウント",
    "@bot_owner による自動化",
    "政府機関のアカウント",
    "国営メディア",
    "Parody account",
    "Commentary account",
    "Fan account",
    "Parody, commentary, and fan account",
    "Automated account",
    "Automated by @bot_owner",
    "State-affiliated media",
  ]) {
    expect(isAccountLabelLine(label), label).toBe(true);
  }
  for (const normal of [
    "パロディ",
    "パロディアカウントを作ってみた",
    "ファンとして応援しています",
    "Parody of a classic song",
  ]) {
    expect(isAccountLabelLine(normal), normal).toBe(false);
  }

  for (const notice of [
    "英語からの翻訳",
    "韓国語からの翻訳",
    "中国語（簡体字）からの翻訳",
    "Grokによる英語からの翻訳",
    "Grokによる英語からの翻訳 · 原文を表示",
    "英語からの翻訳 · 原文を表示",
    "英語からの翻訳 原文を表示",
    "英語からの翻訳原文を表示",
    "英語からの翻訳・原文を表示",
    "Grokによる翻訳",
    "Googleによる英語からの翻訳",
    "原文を表示",
    "元のポストを表示",
    "翻訳を表示",
    "ポストを翻訳",
    "翻訳する",
    "Grokで翻訳",
    "Translated from English",
    "Translated from Chinese (Simplified)",
    "Translated from English by Grok",
    "Translated from English · Show original",
    "Translated from English by Grok · Show original",
    "Translated by Grok",
    "Show original",
    "Show translation",
    "Translate post",
    "Translate with Grok",
  ]) {
    expect(isTranslationMetaLine(notice), notice).toBe(true);
  }
  for (const normal of [
    "翻訳",
    "Translated",
    "英語からの翻訳が自然になった",
    "原文を表示する設定を探している",
    "Translated from English and then edited by hand",
  ]) {
    expect(isTranslationMetaLine(normal), normal).toBe(false);
  }

  expect(
    stripVisibleMetaLines("パロディアカウント\n英語からの翻訳 · 原文を表示\n翻訳された本文です\n2行目の本文"),
  ).toBe("翻訳された本文です\n2行目の本文");
  expect(stripVisibleMetaLines("翻訳された本文です\n英語からの翻訳\n原文を表示")).toBe("翻訳された本文です");
  expect(stripVisibleMetaLines("Translated from Japanese by Grok\nShow original\nHello world")).toBe("Hello world");
  expect(stripVisibleMetaLines("パロディアカウントについての話\n英語からの翻訳がすごい")).toBe(
    "パロディアカウントについての話\n英語からの翻訳がすごい",
  );
});
