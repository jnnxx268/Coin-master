import { countries } from "countries-list";
import { currencies } from "countries-list/currencies";

export const COUNTRY_OPTIONS = Object.entries(countries)
  .map(([code, country]) => ({ code, name: country.name }))
  .sort((left, right) => left.name.localeCompare(right.name));

export const DISPLAY_CURRENCY_OPTIONS = Object.entries(currencies)
  .filter(([, currency]) => !currency.withdrawn)
  .map(([code, currency]) => ({
    code,
    name: currency.name,
    symbol: currency.symbol,
  }))
  .sort((left, right) => left.code.localeCompare(right.code));

export const DISPLAY_CURRENCIES = DISPLAY_CURRENCY_OPTIONS.map(
  (currency) => currency.code,
);

const COUNTRY_CODE_BY_NAME = new Map();
for (const [code, country] of Object.entries(countries)) {
  COUNTRY_CODE_BY_NAME.set(country.name.toLowerCase(), code);
  for (const alias of country.alias || []) {
    COUNTRY_CODE_BY_NAME.set(alias.toLowerCase(), code);
  }
}

const COUNTRY_BY_CODE = new Map(
  COUNTRY_OPTIONS.map((country) => [country.code, country]),
);

const LANGUAGE_BY_CODE = {
  en: "English",
  fr: "French",
  es: "Spanish",
  pt: "Portuguese",
  de: "German",
};

export const normalizeCountryCode = (countryOrCode) => {
  if (typeof countryOrCode !== "string") return "";
  const normalized = countryOrCode.trim();
  if (COUNTRY_BY_CODE.has(normalized)) return normalized;
  return COUNTRY_CODE_BY_NAME.get(normalized.toLowerCase()) || "";
};

export const getCountryName = (countryOrCode) =>
  COUNTRY_BY_CODE.get(normalizeCountryCode(countryOrCode))?.name || "";

export const getCountryDefaultCurrency = (countryOrCode) => {
  const countryCode = normalizeCountryCode(countryOrCode);
  const country = countries[countryCode];
  return (
    country?.currency?.find(
      (currencyCode) => DISPLAY_CURRENCIES.includes(currencyCode),
    ) || "USD"
  );
};

export const getCountryDefaultLanguage = (countryOrCode) => {
  const countryCode = normalizeCountryCode(countryOrCode);
  const country = countries[countryCode];
  return (
    country?.languages
      .map((languageCode) => LANGUAGE_BY_CODE[languageCode])
      .find(Boolean) || "English"
  );
};
