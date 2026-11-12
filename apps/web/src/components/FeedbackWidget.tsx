"use client";
import Script from "next/script";

export function FeedbackWidget() {
  return <Script src="/office-feedback.js" data-module="office" strategy="afterInteractive" />;
}
