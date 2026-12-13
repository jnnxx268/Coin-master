import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata = {
  title: "CoinMaster | Your digital asset workspace",
  description:
    "Explore digital markets, follow your portfolio, and make informed decisions with CoinMaster.",
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Script
          id="tawk-to-live-chat"
          src="https://embed.tawk.to/6b1ebb81a176bc43c45d0a62/default"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
