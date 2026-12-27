// Turn a crawler User-Agent into a readable family name for analytics. Unknown agents return "".

const VIA = [
  [/facebookexternalhit|facebookcatalog|facebot|meta-externalagent/i, "Meta (FB/IG)"],
  [/instagram/i, "Instagram"],
  [/whatsapp\//i, "WhatsApp"],
  [/telegrambot/i, "Telegram"],
  [/twitterbot/i, "X/Twitter"],
  [/tiktok|bytespider|bytedance/i, "TikTok"],
  [/linkedinbot/i, "LinkedIn"],
  [/pinterestbot/i, "Pinterest"],
  [/discordbot/i, "Discord"],
  [/slackbot|slack-imgproxy/i, "Slack"],
  [/googlebot|inspectiontool|storebot-google|adsbot|apis-google|mediapartners|googleother|google-extended|feedfetcher|google-read-aloud/i, "Google"],
  [/bingbot|msnbot|adidxbot/i, "Bing"],
  [/yandex/i, "Yandex"],
  [/baiduspider/i, "Baidu"],
  [/duckduckbot/i, "DuckDuckGo"],
  [/applebot/i, "Apple"],
  [/gptbot|oai-searchbot|chatgpt-user/i, "OpenAI"],
  [/claudebot|claude-web|anthropic/i, "Anthropic"],
  [/perplexitybot/i, "Perplexity"],
  [/amazonbot/i, "Amazon"],
  [/ccbot/i, "Common Crawl"],
  [/ahrefs/i, "Ahrefs"],
  [/semrush/i, "Semrush"],
  [/mj12/i, "Majestic"],
  [/petalbot/i, "Huawei"],
  [/curl\//i, "curl"],
  [/wget/i, "wget"],
  [/python/i, "Python"],
  [/headlesschrome/i, "Headless Chrome"],
];

export function viaOf(ua) {
  const s = String(ua || "");
  for (const [re, name] of VIA) if (re.test(s)) return name;
  return "";
}
