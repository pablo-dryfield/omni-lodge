import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup as toHtml } from "react-dom/server";
import WhatsAppFormattedText from "./WhatsAppFormattedText";

it("renders reminder labels and preserves line breaks", () => {
  render(<div data-testid="message"><WhatsAppFormattedText>{
    "🎟️ *Booking:* TA54APCH\n⏰ *Start time:* 21:00\n👥 *Guests:* 1"
  }</WhatsAppFormattedText></div>);

  expect(screen.getByText("Booking:").tagName).toBe("STRONG");
  expect(screen.getByText("Start time:").tagName).toBe("STRONG");
  expect(screen.getByText("Guests:").tagName).toBe("STRONG");
  expect(screen.getByTestId("message").textContent).toBe("🎟️ Booking: TA54APCH\n⏰ Start time: 21:00\n👥 Guests: 1");
});

it("supports inline styles while keeping code literal", () => {
  render(<WhatsAppFormattedText>{
    "*Bold _italic_* ~removed~ `*literal*` ```_also literal_```"
  }</WhatsAppFormattedText>);

  expect(screen.getByText("italic").tagName).toBe("EM");
  expect(screen.getByText("Bold").tagName).toBe("STRONG");
  expect(screen.getByText("removed").tagName).toBe("S");
  expect(screen.getByText("*literal*").tagName).toBe("CODE");
  expect(screen.getByText("_also literal_").tagName).toBe("CODE");
});

it("preserves links, identifiers and unfinished or doubled markers", () => {
  const text = "https://example.test/a_b_c?value=*code* first_last_name a*b*c **double** *unfinished";
  const markup = toHtml(<WhatsAppFormattedText>{text}</WhatsAppFormattedText>);

  expect(markup).toBe(text);
});

it("keeps HTML as escaped text", () => {
  const markup = toHtml(<WhatsAppFormattedText>{
    '*<img src=x onerror="alert(1)">* <script>alert(1)</script>'
  }</WhatsAppFormattedText>);

  expect(markup).toBe('<strong>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</strong> &lt;script&gt;alert(1)&lt;/script&gt;');
});
