import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { matcher } from "../renderer/src/state";
import { blank, defaults, key, type Source, schema } from "../shared";
import { mockAvatarSvg, samples } from "./mock";
import { emptyNotifications, mediaURL, merge, parse, parseProfile } from "./posts";
import { Store } from "./store";

const s: Source = { kind: "おすすめ", user: "", account: crypto.randomUUID() };
const tweet = {
  rest_id: "42",
  legacy: { full_text: "空 &amp; 海" },
  core: { user_results: { result: { core: { screen_name: "sample", name: "空" } } } },
};
describe("X応答の正規化", () => {
  it("投稿ゼロでも対象のプロフィールだけを取得する", () => {
    const data = {
      data: {
        user: {
          result: {
            core: { screen_name: "FlowTest", name: "テスト" },
            legacy: {
              followers_count: 0,
              friends_count: 32,
              location: "日本",
              pinned_tweet_ids_str: ["42"],
              url: "javascript:fake",
              profile_banner_url: "https://example.com/invalid",
            },
          },
        },
      },
    };
    expect(parseProfile(data, "flowtest")).toMatchObject({
      user: "FlowTest",
      following: 32,
      followers: 0,
      location: "日本",
      pinned: "42",
      website: undefined,
      banner: undefined,
    });
    expect(parseProfile(data, "other")).toBeUndefined();
    expect(parseProfile(null, "test")).toBeUndefined();
    const xwebProfile = {
      data: {
        user_result_by_screen_name: {
          result: {
            core: { screen_name: "FlowTest", name: "テスト" },
            profile_metadata: { pinned_tweet_ids_str: ["77"] },
          },
        },
      },
    };
    expect(parseProfile(xwebProfile, "flowtest")).toMatchObject({ user: "FlowTest", pinned: "77" });
    const pinTimeline = parse({
      data: {
        user: {
          result: {
            timeline: {
              instructions: [
                {
                  type: "TimelinePinEntry",
                  entry: {
                    entryId: "tweet-77",
                    content: { itemContent: { tweet_results: { result: { ...tweet, rest_id: "77" } } } },
                  },
                },
                {
                  type: "TimelineAddEntries",
                  entries: [
                    {
                      entryId: "tweet-88",
                      content: { itemContent: { tweet_results: { result: { ...tweet, rest_id: "88" } } } },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    });
    expect(pinTimeline).toMatchObject([
      { id: "77", pinned: true },
      { id: "88", pinned: undefined },
    ]);
  });
  it("自分の投稿とプロフィールは同一アカウント内だけで共有する", () => {
    const own: Source = { ...s, kind: "自分の投稿", user: "Alice" };
    const other: Source = { ...s, kind: "ユーザー", user: "alice" };
    expect(key(own)).toBe(key(other));
    expect(key(own)).not.toBe(key({ ...other, account: crypto.randomUUID() }));
  });

  it("detailsとcountsに分かれた投稿を本文・日時・件数を含めて変換する", () => {
    const modern = {
      ...tweet,
      core: {
        user_results: {
          result: {
            core: { screen_name: "sample", name: "空" },
            profile_bio: { description: "x-web自己紹介" },
            verification: { is_blue_verified: true },
          },
        },
      },
      legacy: {},
      details: { full_text: "本文 https://t.co/example https://t.co/pic", created_at_ms: "1700000000000" },
      counts: { favorite_count: 0, reply_count: 4, retweet_count: 9 },
      views: { count: "120" },
      media_entities2: [
        {
          media_url_https: "https://pbs.twimg.com/media/xweb",
          expanded_url: "https://x.com/sample/status/42/photo/1",
        },
      ],
      url_entities: [
        { url: "https://t.co/example", expanded_url: "https://example.org/" },
        { url: "https://t.co/pic", expanded_url: "https://x.com/sample/status/42/photo/1" },
      ],
    };
    const rows = parse({ tweet_results: { result: modern } });
    expect(rows).toMatchObject([
      {
        text: "本文 https://example.org/",
        bio: "x-web自己紹介",
        verified: true,
        time: 1700000000000,
        stats: ["4", "9", "0", "120"],
        media: [{ url: "https://pbs.twimg.com/media/xweb" }],
      },
    ]);
  });
  it("分離された添付画像と動画を重複なく取り込み、外部リンクは残す", () => {
    const image = { media_url_https: "https://pbs.twimg.com/media/a" };
    const result = {
      ...tweet,
      details: { full_text: "本文 https://t.co/a https://t.co/abc" },
      legacy: { entities: { media: [{ expanded_url: "https://x.com/sample/status/42/photo/1" }] } },
      url_entities: [{ url: "https://t.co/a", expanded_url: "https://example.org/" }],
      media_entities_v2: [
        image,
        image,
        {
          media_url_https: "https://pbs.twimg.com/media/b",
          type: "animated_gif",
          video_info: {
            variants: [
              { content_type: "video/mp4", bitrate: 300, url: "https://example.org/b.mp4" },
              { content_type: "video/mp4", bitrate: 100, url: "https://video.twimg.com/low.mp4" },
              { content_type: "video/mp4", bitrate: 200, url: "https://video.twimg.com/b.mp4" },
            ],
          },
        },
      ],
    };
    expect(parse({ tweet_results: { result } })).toMatchObject([
      {
        text: "本文 https://example.org/",
        link: "https://example.org/",
        media: [{ url: image.media_url_https }, { video: "https://video.twimg.com/b.mp4", gif: true }],
      },
    ]);
  });
  it("本文の表示範囲外にある添付リンクだけを省略し、取得できない画像のリンクは残す", () => {
    const full_text = "🌊 https://t.co/pic";
    const read = (end: number, host = "pbs.twimg.com") =>
      parse({
        tweet_results: {
          result: {
            ...tweet,
            details: { full_text, display_text_range: [0, end] },
            attachment: { media_url_https: `https://${host}/media/a` },
          },
        },
      })[0];
    expect(read(1).text).toBe("🌊");
    expect(read(Array.from(full_text).length).text).toBe(full_text);
    expect(read(1, "example.org")).toMatchObject({ text: full_text, media: [] });
  });
  it("添付だけの投稿を再取得して古いリンク表示を更新する", () => {
    const url = "https://t.co/photo";
    const old = parse({ tweet_results: { result: { ...tweet, legacy: { full_text: url } } } });
    const result = {
      ...tweet,
      legacy: { full_text: url, entities: { media: [{ url }] } },
      media_entities: [{ media_url_https: "https://pbs.twimg.com/media/a" }],
    };
    expect(merge(old, parse({ tweet_results: { result } }))).toMatchObject([
      { id: "42", text: "", media: [{ url: "https://pbs.twimg.com/media/a" }] },
    ]);
  });
  it("新形式の引用とリポスト、本文なしの画像を維持する", () => {
    const picture = {
      ...tweet,
      legacy: { entities: { media: [{ media_url_https: "https://pbs.twimg.com/media/picture" }] } },
    };
    const quote = { ...tweet, rest_id: "43", quoted_tweet_results: { result: picture } };
    const rt = { ...tweet, rest_id: "44", legacy: { retweeted_status_results: { result: quote } } };
    expect(parse({ tweet_results: { result: rt } })).toMatchObject([
      {
        id: "43",
        rt: "sample",
        quote: { id: "42", media: [{ url: "https://pbs.twimg.com/media/picture" }] },
      },
    ]);
  });
  it("投稿者と表示回数しか変換できないデータを成功として返さない", () => {
    expect(parse({ tweet_results: { result: { ...tweet, legacy: {}, views: { count: "1" } } } })).toEqual([]);
  });
  it("欠損項目や削除済みの投稿を読み飛ばす", () => {
    expect(
      parse([null, {}, { tweet_results: { result: {} } }, { tweet_results: { result: tweet } }]),
    ).toMatchObject([{ id: "42", user: "sample", text: "空 & 海" }]);
  });
  it("引用を展開し重複を除く", () => {
    const item = {
      tweet_results: { result: { ...tweet, quoted_status_result: { result: { ...tweet, rest_id: "2" } } } },
    };
    expect(parse([item, item])).toMatchObject([{ id: "42", quote: { id: "2" } }]);
  });
  it("空の通知一覧と未対応の形式、取得エラーを区別する", () => {
    expect(emptyNotifications({ globalObjects: { tweets: {}, notifications: {} } })).toBe(true);
    expect(emptyNotifications({ timeline: { instructions: [{ addEntries: { entries: [] } }] } })).toBe(true);
    expect(
      emptyNotifications({
        data: {
          viewer_v2: {
            user_results: {
              result: {
                notification_timeline: {
                  timeline: {
                    instructions: [
                      {
                        __typename: "TimelineAddEntries",
                        entries: [
                          {
                            entry_id: "cursor-top-1",
                            content: { __typename: "TimelineTimelineCursor" },
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      }),
    ).toBe(true);
    expect(
      emptyNotifications({
        data: {
          viewer_v2: {
            user_results: {
              result: {
                notification_timeline: {
                  timeline: {
                    instructions: [
                      {
                        __typename: "TimelineAddEntries",
                        entries: [{ entry_id: "notification-1", content: { __typename: "TimelineTimelineItem" } }],
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      }),
    ).toBe(false);
    expect(emptyNotifications({ globalObjects: { tweets: {}, notifications: { unrecognized: {} } } })).toBe(
      false,
    );
    expect(emptyNotifications({ globalObjects: { tweets: {} }, errors: [{ code: 1 }] })).toBe(false);
    expect(emptyNotifications({})).toBe(false);
  });
  it("ポストのないフォロー通知を保持し、同じIDを重複させない", () => {
    const rows = parse({
      globalObjects: {
        users: {
          1: { profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a.jpg" },
          2: { profile_image_url_https: "https://pbs.twimg.com/profile_images/2/b.jpg" },
        },
        notifications: {
          abc: {
            message: { text: "フォローされました" },
            template: { aggregateUserActionsV1: { fromUsers: [{ user: { id: "1" } }, { user: { id: "2" } }] } },
          },
        },
      },
    });
    expect(rows).toMatchObject([
      {
        noticeOnly: true,
        text: "フォローされました",
        avatar: "https://pbs.twimg.com/profile_images/1/a.jpg",
        avatars: [
          "https://pbs.twimg.com/profile_images/1/a.jpg",
          "https://pbs.twimg.com/profile_images/2/b.jpg",
        ],
      },
    ]);
    expect(merge(rows, rows)).toHaveLength(1);
    const modern = parse({
      __typename: "TimelineNotification",
      id: "n2",
      timestamp_ms: "1700000000000",
      rich_message: { text: "いいねされました" },
      template: {
        from_users: [
          { user_results: { result: { avatar: { image_url: "https://pbs.twimg.com/profile_images/3/c.jpg" } } } },
        ],
      },
    });
    expect(modern).toMatchObject([
      {
        noticeOnly: true,
        text: "いいねされました",
        time: 1700000000000,
        avatar: "https://pbs.twimg.com/profile_images/3/c.jpg",
        avatars: ["https://pbs.twimg.com/profile_images/3/c.jpg"],
      },
    ]);
    // アイコン欠落の通知でマージしても既存のアイコンと時刻を引き継ぐ
    const withoutIcon = parse({
      __typename: "TimelineNotification",
      id: "n2-new",
      rich_message: { text: "いいねされました" },
    });
    expect(merge(modern, withoutIcon)).toMatchObject([
      {
        noticeOnly: true,
        text: "いいねされました",
        time: 1700000000000,
        avatar: "https://pbs.twimg.com/profile_images/3/c.jpg",
        avatars: ["https://pbs.twimg.com/profile_images/3/c.jpg"],
      },
    ]);
  });
  it("通知からポストと時刻を取り出す", () => {
    const payload = {
      globalObjects: {
        tweets: { 42: { id_str: "42", user_id_str: "1", full_text: "text" } },
        users: { 1: { name: "サンプル", screen_name: "sample" } },
        notifications: {
          n1: {
            timestampMs: "1700000000000",
            message: { text: "通知テスト" },
            template: { aggregateUserActionsV1: { targetObjects: [{ tweet: { id: "42" } }] } },
          },
        },
      },
    };
    expect(parse(payload)).toMatchObject([{ id: "42", notice: "通知テスト", time: 1700000000000 }]);
  });
  it("外部URLの埋め込みカードを新旧GraphQL・unified_cardから抽出し、投票カード等は除外する", () => {
    const withCard = {
      ...tweet,
      rest_id: "501",
      legacy: {},
      details: { full_text: "リリースしました https://t.co/gh1", created_at_ms: "1700000000000" },
      url_entities: [{ url: "https://t.co/gh1", expanded_url: "https://github.com/example/repo/releases/tag/v1" }],
      card: {
        rest_id: "https://t.co/gh1",
        legacy: {
          name: "summary_large_image",
          url: "https://t.co/gh1",
          binding_values: [
            { key: "title", value: { string_value: "Release v1 · example/repo" } },
            { key: "description", value: { string_value: "Windows専用パッチ" } },
            { key: "vanity_url", value: { string_value: "github.com" } },
            { key: "card_url", value: { string_value: "https://t.co/gh1" } },
            {
              key: "summary_photo_image_large",
              value: { image_value: { url: "https://pbs.twimg.com/card_img/123/thumb.jpg" } },
            },
          ],
        },
      },
    };
    expect(parse({ tweet_results: { result: withCard } })).toMatchObject([
      {
        id: "501",
        text: "リリースしました https://github.com/example/repo/releases/tag/v1",
        link: "https://github.com/example/repo/releases/tag/v1",
        card: {
          url: "https://github.com/example/repo/releases/tag/v1",
          title: "Release v1 · example/repo",
          description: "Windows専用パッチ",
          domain: "github.com",
          image: "https://pbs.twimg.com/card_img/123/thumb.jpg",
        },
      },
    ]);

    const unified = {
      ...tweet,
      rest_id: "502",
      legacy: { full_text: "" },
      card: {
        legacy: {
          name: "unified_card",
          binding_values: [
            {
              key: "unified_card",
              value: {
                string_value: JSON.stringify({
                  destination_objects: {
                    d1: {
                      type: "browser",
                      data: { url_data: { url: "https://example.org/docs", vanity: "example.org" } },
                    },
                  },
                  component_objects: {
                    c1: {
                      type: "details",
                      data: {
                        title: { content: "公式ドキュメント" },
                        subtitle: { content: "導入手順のまとめ" },
                      },
                    },
                  },
                  media_entities: {
                    m1: { media_url_https: "https://pbs.twimg.com/card_img/999/doc.png" },
                  },
                }),
              },
            },
          ],
        },
      },
    };
    expect(parse({ tweet_results: { result: unified } })).toMatchObject([
      {
        id: "502",
        text: "",
        card: {
          url: "https://example.org/docs",
          title: "公式ドキュメント",
          description: "導入手順のまとめ",
          domain: "example.org",
          image: "https://pbs.twimg.com/card_img/999/doc.png",
        },
      },
    ]);

    const poll = {
      ...tweet,
      rest_id: "503",
      legacy: { full_text: "アンケート" },
      card: {
        legacy: {
          name: "poll2choice_text_only",
          url: "https://t.co/poll",
          binding_values: [{ key: "title", value: { string_value: "選択肢" } }],
        },
      },
    };
    expect(parse({ tweet_results: { result: poll } })[0].card).toBeUndefined();
  });
  it("長文と動画の変換で高画質のMP4を優先する", () => {
    const result = {
      ...tweet,
      note_tweet: { note_tweet_results: { result: { text: "長文" } } },
      legacy: {
        extended_entities: {
          media: [
            {
              media_url_https: "https://pbs.twimg.com/test.jpg",
              video_info: {
                variants: [1, 3, 2].map((bitrate) => ({
                  bitrate,
                  content_type: "video/mp4",
                  url: `https://video.twimg.com/${bitrate}.mp4`,
                })),
              },
            },
          ],
        },
      },
    };
    expect(parse({ tweet_results: { result } })).toMatchObject([
      { text: "長文", media: [{ video: "https://video.twimg.com/3.mp4" }] },
    ]);
  });
  it("画像配信元を限定する", () => {
    expect(mediaURL("https://pbs.twimg.com/media/a")).toBeTruthy();
    expect(mediaURL("https://pbs.twimg.com.fake.example/a")).toBeUndefined();
    expect(mediaURL("file:///x")).toBeUndefined();
  });
  it("表示からの再取得で欠けた数値を補い、通常の応答を優先する", () => {
    const original = { ...samples(s, Date.now(), 1)[0], text: "本来の投稿", stats: ["1", "2", "0", "4"] };
    const preview = { ...original, visibleOnly: true, text: "画面", stats: ["–", "–", "7", "–"] };
    expect(merge([{ ...preview, stats: undefined }], [preview])[0].stats?.[2]).toBe("7");
    expect(merge([preview], [original])[0]).toEqual(original);
    expect(merge([original], [preview])[0]).toEqual(original);
  });
  it("画面から反応数の欠損と広告の判定を補い、通常取得した本文と0件を維持する", () => {
    const full = { ...samples(s, Date.now(), 1)[0], text: "全文", stats: ["–", "2", "0", "–"] };
    const visible = { ...full, visibleOnly: true, ad: true, text: "一部", stats: ["3", "–", "7", "100"] };
    const [item] = merge([full], [visible]);
    expect(item).toMatchObject({ text: "全文", stats: ["3", "2", "0", "100"], ad: true });
    expect(matcher({ ...blank, ads: true })(item)).toBe(false);
  });
  it("複数形式の広告識別子を扱い、通常の投稿は残す", () => {
    const item = { tweet_results: { result: tweet } };
    for (const meta of [
      { promoted_metadata: {} },
      { promotedMetadata: {} },
      { promotedContent: {} },
      { promoted_content: {} },
      { adMetadata: {} },
      { entry_id: "promoted-tweet-42" },
      { entryId: "conversationthread-801-promoted-tweet-42" },
      { tweetDisplayType: "Promoted" },
      { clientEventInfo: { component: "promoted_tweet" } },
    ]) {
      expect(parse({ ...meta, content: item })[0].ad).toBe(true);
    }
    const cardAd = parse({
      tweet_results: {
        result: {
          ...tweet,
          card: {
            legacy: {
              name: "summary_large_image",
              url: "https://t.co/starlink",
              binding_values: [
                { key: "title", value: { string_value: "今すぐ注文" } },
                { key: "description", value: { string_value: "starlink.comからの広告" } },
                { key: "vanity_url", value: { string_value: "starlink.com" } },
              ],
            },
          },
        },
      },
    });
    expect(cardAd[0].ad).toBe(true);
    expect(parse(item)[0].ad).toBe(false);
  });
  it("同一IDは新しい情報を優先する", () => {
    const rows = samples(s, Date.now(), 2);
    expect(merge(rows, [{ ...rows[0], text: "更新" }]).map((v) => v.text)).toEqual(["更新", rows[1].text]);
  });
  it("返信先と一致する本文先頭のメンションだけを除去し、異なる宛先や通常メンションは維持する", () => {
    const mk = (id: string, full_text: string, reply?: string, media?: unknown[]) => ({
      tweet_results: {
        result: {
          ...tweet,
          rest_id: id,
          legacy: {
            full_text,
            ...(reply ? { in_reply_to_screen_name: reply, in_reply_to_status_id_str: "1" } : {}),
            ...(media ? { extended_entities: { media } } : {}),
          },
        },
      },
    });
    const rows = parse([
      mk("701", "@Alice こんにちは", "alice"),
      mk("702", "@alice @bob こんにちは", "alice"),
      mk("703", "@bob こんにちは", "alice"),
      mk("704", "@alice_sub こんにちは", "alice"),
      mk("705", "@alice 通常のメンション"),
      mk("706", "@alice https://t.co/img", "alice", [
        { url: "https://t.co/img", media_url_https: "https://pbs.twimg.com/media/reply.jpg" },
      ]),
      mk("707", "@alice", "alice"),
    ]);
    expect(rows.map((p) => [p.id, p.text, p.reply])).toEqual([
      ["701", "こんにちは", "alice"],
      ["702", "@bob こんにちは", "alice"],
      ["703", "@bob こんにちは", "alice"],
      ["704", "@alice_sub こんにちは", "alice"],
      ["705", "@alice 通常のメンション", ""],
      ["706", "", "alice"],
      ["707", "@alice", "alice"],
    ]);
  });
  it("TweetDetailに含まれる関連投稿セクションやDiscover more以降の投稿を除外する", () => {
    const payload = {
      data: {
        threaded_conversation_with_injections_v2: {
          instructions: [
            {
              type: "TimelineAddEntries",
              entries: [
                {
                  entryId: "tweet-800",
                  content: {
                    itemContent: {
                      tweet_results: { result: { ...tweet, rest_id: "800", legacy: { full_text: "対象ポスト" } } },
                    },
                  },
                },
                {
                  entryId: "conversationthread-801",
                  content: {
                    items: [
                      {
                        item: {
                          clientEventInfo: { details: { conversationDetails: { conversationSection: "HighQuality" } } },
                          itemContent: {
                            tweet_results: {
                              result: {
                                ...tweet,
                                rest_id: "801",
                                legacy: {
                                  full_text: "@sample 返信です",
                                  in_reply_to_screen_name: "sample",
                                  in_reply_to_status_id_str: "800",
                                },
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                },
                {
                  entryId: "tweet-802",
                  content: {
                    clientEventInfo: { details: { conversationDetails: { conversationSection: "RelatedTweet" } } },
                    itemContent: {
                      tweet_results: { result: { ...tweet, rest_id: "802", legacy: { full_text: "関連投稿1" } } },
                    },
                  },
                },
                {
                  entryId: "label-discover-more-1",
                  content: {
                    itemContent: { __typename: "TimelineLabel", text: "さらに見つける" },
                  },
                },
                {
                  entryId: "tweet-803",
                  content: {
                    itemContent: {
                      tweet_results: { result: { ...tweet, rest_id: "803", legacy: { full_text: "関連投稿2" } } },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    };
    expect(parse(payload)).toMatchObject([
      { id: "800", text: "対象ポスト" },
      { id: "801", text: "返信です", parent: "800", reply: "sample" },
    ]);
  });
  it("おすすめ・フォロー中向けにXの応答順を維持して先頭配置と末尾追記ができる", () => {
    const older = { ...samples(s, 1000, 1)[0], id: "10", time: 1000, text: "古いバズ投稿" };
    const newer = { ...samples(s, 5000, 1)[0], id: "20", time: 5000, text: "新しい投稿" };
    const cached = { ...samples(s, 9000, 1)[0], id: "30", time: 9000, text: "既存キャッシュ" };
    const nextOld = { ...samples(s, 8000, 1)[0], id: "40", time: 8000, text: "追加読み込み" };
    // refresh (prepend): Xの返却順 [10, 20] を先頭に保ち、既存キャッシュ [30] を後ろへ残す
    const refreshed = merge([cached, newer], [older, newer], "prepend");
    expect(refreshed.map((p) => p.id)).toEqual(["10", "20", "30"]);
    // more (append): 既存順を保ったまま重複を更新し、未取得 [40] を末尾に追記する
    const appended = merge(refreshed, [{ ...cached, text: "更新後キャッシュ" }, nextOld], "append");
    expect(appended.map((p) => p.id)).toEqual(["10", "20", "30", "40"]);
    expect(appended[2].text).toBe("更新後キャッシュ");
  });
  it("生テキストの仮通知を構造化済みの返信投稿で置き換える", () => {
    const legacyNotice = {
      noticeOnly: true,
      id: "notice-old",
      user: "",
      name: "通知",
      text: "サポート\n@helper\n10月22日\n返信先: @meさん\n返信の本文テキストです",
      media: [],
      time: 0,
    };
    const structured = {
      id: "99",
      user: "helper",
      name: "サポート",
      text: "返信の本文テキストです",
      reply: "me",
      media: [],
      time: 1700000000000,
    };
    expect(merge([legacyNotice], [structured])).toEqual([structured]);
    const oldFollow = {
      noticeOnly: true,
      id: "notice-follow-old",
      user: "",
      name: "通知",
      text: "Alice\nさんにフォローされました·\n15時間",
      media: [],
      time: 100,
    };
    const newFollow = {
      noticeOnly: true,
      id: "notice-follow-new",
      user: "",
      name: "通知",
      text: "Aliceさんにフォローされました",
      media: [],
      time: 100,
    };
    expect(merge([oldFollow], [newFollow])).toEqual([newFollow]);
  });
});
describe("設定とキャッシュ", () => {
  it("不正な設定ファイルを拒否する", () => {
    expect(schema.safeParse({ ...defaults(), spaces: [] }).success).toBe(false);
    expect(schema.safeParse({ ...defaults(), accent: "url(x)" }).success).toBe(false);
    expect(schema.safeParse({ ...defaults(), refreshInterval: 10 }).success).toBe(false);
    expect(schema.safeParse({ ...defaults(), refreshInterval: 15 }).success).toBe(true);
    expect(schema.safeParse({ ...defaults(), refreshInterval: 45 }).success).toBe(true);
  });
  it("旧設定ファイルに自動更新間隔がなくても既定値で復元できる", () => {
    const base = defaults();
    const { refreshInterval: _ignored, ...legacyGlobal } = base;
    const legacyCol = {
      id: crypto.randomUUID(),
      account: crypto.randomUUID(),
      kind: "フォロー中" as const,
      user: "",
      title: "",
      width: 350,
      density: -1,
      mode: "保留" as const,
      filter: blank,
    };
    const parsed = schema.parse({
      ...legacyGlobal,
      spaces: [{ id: base.active, name: "メイン", columns: [legacyCol] }],
    });
    expect(parsed.refreshInterval).toBe(0);
    expect(parsed.spaces[0].columns[0].refreshInterval).toBe(-1);
  });
  it("同じアカウントと取得元を共有する", () => {
    expect(key(s)).toEqual(key({ ...s }));
    expect(key(s)).not.toEqual(key({ ...s, account: crypto.randomUUID() }));
  });
  it("正規表現、ユーザー、メディアで絞り込む", () => {
    const post = { ...samples(s, Date.now())[0], text: "試験123", media: [] };
    expect(matcher(blank)(post)).toBe(true);
    expect(matcher({ ...blank, users: `@${post.user}` })(post)).toBe(false);
    expect(matcher({ ...blank, regex: "試験[0-9]+" })(post)).toBe(false);
    expect(matcher({ ...blank, media: true })(post)).toBe(false);
  });
  it("再起動後に設定と既読を復元し期限切れと削除を反映する", () => {
    const dir = mkdtempSync(join(tmpdir(), "flow-db-"));
    const a = new Store(dir);
    const c = { ...defaults(), width: 471 };
    a.save(c);
    const pos = { top: "123", read: "456", offset: 13 };
    a.position("abc", pos);
    a.put(key(s), { posts: samples(s, Date.now()), updated: Date.now() });
    a.put("partial", {
      posts: [{ ...samples(s, 1, 1)[0], cachedAt: 1 }, ...samples(s, Date.now(), 1)],
      updated: Date.now(),
    });
    a.put("missing", {
      updated: Date.now(),
      posts: [
        {
          id: "42",
          name: "テスト",
          user: "test",
          text: "",
          media: [],
          time: 0,
          stats: ["–", "–", "–", "10"],
        },
      ],
    });
    a.put("expired", { posts: samples(s, Date.now()), updated: 1 });
    a.db.close();
    const b = new Store(dir);
    expect(b.config).toEqual(c);
    expect(b.get("missing")).toMatchObject({ updated: 0, posts: [] });
    expect(b.get("partial").posts).toHaveLength(1);
    expect(b.position("abc")).toEqual(pos);
    expect(b.get("expired").posts).toHaveLength(0);
    expect(b.get(key(s)).posts).toHaveLength(30);
    b.remove(s.account);
    expect(b.get(key(s)).posts).toHaveLength(0);
    b.clear();
    expect(b.position("abc")).toBeUndefined();
    b.db.close();
  });
  it("アカウントアイコンをローカル保存し、キャッシュ削除では保持・アカウント削除で消去する", () => {
    const dir = mkdtempSync(join(tmpdir(), "flow-avatar-"));
    const accountId = crypto.randomUUID();
    const store = new Store(dir);
    store.save({
      ...defaults(),
      accounts: [{ id: accountId, handle: "alice", color: "#479aff", notify: false }],
    });
    const svg = mockAvatarSvg("alice");
    const svgUrl = store.saveAvatar(accountId, svg, "image/svg+xml", "mock:alice");
    expect(svgUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(existsSync(join(dir, "data", "avatars", `${accountId}.svg`))).toBe(true);

    // 画像形式が変わって上書きされた場合は旧ファイルを整理する
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const pngUrl = store.saveAvatar(accountId, png, "image/png", "https://pbs.twimg.com/profile_images/1/a.jpg");
    expect(pngUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(existsSync(join(dir, "data", "avatars", `${accountId}.svg`))).toBe(false);
    expect(existsSync(join(dir, "data", "avatars", `${accountId}.png`))).toBe(true);

    // キャッシュ削除でもアカウントアイコンは残る
    store.clear();
    expect(store.avatarDataUrl(accountId)).toBe(pngUrl);
    expect(store.avatarSource(accountId)).toBe("https://pbs.twimg.com/profile_images/1/a.jpg");
    store.db.close();

    // 再起動後もオフラインで復元でき、アカウント削除時にファイルごと消える
    const reopened = new Store(dir);
    expect(reopened.loadAvatars()).toEqual({ [accountId]: pngUrl });
    reopened.remove(accountId);
    expect(reopened.avatarDataUrl(accountId)).toBeUndefined();
    expect(existsSync(join(dir, "data", "avatars", `${accountId}.png`))).toBe(false);
    reopened.db.close();
  });
});
