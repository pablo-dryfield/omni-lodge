import { Router } from "express";
import rateLimit from "express-rate-limit";
import { randomBytes } from "node:crypto";
import { balanceResult } from "../services/bookings/bookingBalanceService.js";
const router = Router();
router.get(
  "/result",
  rateLimit({
    windowMs: 60000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  async (req, res, next) => {
    try {
      const state = await balanceResult(String(req.query.reference ?? "")),
        nonce = randomBytes(18).toString("base64");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      );
      const title = state.paid
        ? "Payment received"
        : state.processing
          ? "Confirming your payment"
          : "Payment not confirmed";
      const text = state.paid
        ? "Your payment has been received. Please return to the team to complete check-in."
        : state.processing
          ? "We are checking your payment. Please keep this page open or ask the team to refresh the booking."
          : "Please speak to the team before trying another payment.";
      res
        .type("html")
        .send(
          `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">${state.processing ? '<meta http-equiv="refresh" content="5">' : ""}<title>${title} · OmniLodge</title><style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#0e1020;color:#f5f7ff;font:17px/1.6 system-ui,sans-serif}main{max-width:480px;width:100%;text-align:center;background:#191d32;padding:32px 24px;border:1px solid #39425f;border-radius:20px}h1{font-size:28px;line-height:1.2}small{color:#aab8d8}a{display:inline-block;padding:10px 24px;background:#2185ef;color:white;border-radius:8px;text-decoration:none}</style></head><body><main><small>OmniLodge</small><h1>${title}</h1><p>${text}</p>${state.processing ? '<a href="">Check again</a>' : ""}</main></body></html>`,
        );
    } catch (e) {
      next(e);
    }
  },
);
export default router;
