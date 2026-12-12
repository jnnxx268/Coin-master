import CoinMasterApp from "../../page";

export const instant = false;

export default async function MarketCoinPage({ params }) {
  const { coin } = await params;
  return <CoinMasterApp initialMarketCoinId={coin.toLowerCase()} />;
}
