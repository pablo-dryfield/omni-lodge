import { photoHtml } from "./photoHtml";
import { photoDescription } from "./photoDescriptions";

const photo = { src: "https://example.test/garden.jpg", alt: "Table & chairs", caption: "", width: 900, height: 600 };

it("embeds a responsive image by itself unless a link or caption is provided", () => {
  const html = photoHtml(photo);
  expect(html).toMatch(/^<img src="https:\/\/example\.test\/garden\.jpg" alt="Table &amp; chairs"/);
  expect(html).toContain('width="900" height="600"');
  expect(html).toContain("max-width:100%;height:auto");
  expect(html).not.toMatch(/<a |<figure| rel=| target=/);
  expect(photoHtml({ ...photo, height: 0 })).not.toMatch(/ width=| height=/);
});

it("preserves tracking fields, escapes edited text and omits rel and target", () => {
  const href = "https://example.test/?utm_source=site&utm_medium=affiliate&utm_campaign=summer";
  const alt = 'Photo "1" <summer> & friends';
  const caption = "Friends </figcaption><script>alert(1)</script>";
  const html = photoHtml({ ...photo, href, alt, caption });
  expect(html).toContain("&amp;utm_medium=affiliate&amp;utm_campaign=summer");
  expect(html).not.toMatch(/ rel=| target=|<script>/);
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("figure > a")?.getAttribute("href")).toBe(href);
  expect(doc.querySelector("a > img")?.getAttribute("alt")).toBe(alt);
  expect(doc.querySelector("figcaption")?.textContent).toBe(caption);
});

it.each(["javascript:alert(1)", "data:image/svg+xml,bad", "http://example.test/", "https://x:y@example.test/", "/relative"])(
  "disallows unsafe image or tracking URLs such as %s", value => {
    expect(photoHtml({ ...photo, src: value })).toBe("");
    expect(photoHtml({ ...photo, href: value })).toBe("");
  }
);

it("uses the supplied description for new images and requires nonempty alt text", () => {
  expect(photoDescription("https://example.test/01-e2e9c1ac57e0.jpg", "Pub Crawl")).toContain("orange wristbands");
  expect(photoDescription(photo.src, photo.alt)).toBe(photo.alt);
  expect(photoHtml({ ...photo, alt: "  " })).toBe("");
});
