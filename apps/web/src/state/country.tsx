import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type CountryCode, type DeliveryCountry } from '../api';
import { errorMessage } from '../lib/errors';
import { loadJson, saveJson } from '../lib/storage';

/**
 * The "Deliver to" country chosen in the header, so people can browse without giving their email. It sets the
 * VAT shown in prices and the currency a visitor sees. An order still uses the customer's own delivery
 * country and currency from their account; the checkout review says when they differ.
 */
interface CountryContextValue {
  countries: DeliveryCountry[];
  /** The selected country, or null until the list has loaded. */
  country: DeliveryCountry | null;
  setCountry: (code: CountryCode) => void;
  error: string | null;
}

const CountryContext = createContext<CountryContextValue | null>(null);

export function CountryProvider({ children }: { children: ReactNode }) {
  const [countries, setCountries] = useState<DeliveryCountry[]>([]);
  const [code, setCode] = useState<CountryCode>(() => (loadJson<string>('deliveryCountry', 'GB') === 'IE' ? 'IE' : 'GB'));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.countries().then(setCountries).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    saveJson('deliveryCountry', code);
  }, [code]);

  const country = countries.find((c) => c.code === code) ?? countries[0] ?? null;
  return (
    <CountryContext.Provider value={{ countries, country, setCountry: setCode, error }}>{children}</CountryContext.Provider>
  );
}

export function useCountry() {
  const ctx = useContext(CountryContext);
  if (!ctx) throw new Error('useCountry must be used inside CountryProvider');
  return ctx;
}
