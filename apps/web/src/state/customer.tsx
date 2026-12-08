import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { loadJson, removeKey, saveJson } from '../lib/storage';

/**
 * The customer's email, remembered on this device once one of their orders has been PAID: the bank confirmed
 * the payment, which is our stand-in for verifying the customer (there is no login; real verification would
 * send a code or sign-in link to the email). Typing an email alone never shows anyone's orders.
 * A refresh or a later visit still shows "My orders" and fills in checkout. "Not you?" forgets it.
 */
interface CustomerContextValue {
  email: string | null;
  remember: (email: string) => void;
  forget: () => void;
}

const KEY = 'customerEmail';
const CustomerContext = createContext<CustomerContextValue | null>(null);

export function CustomerProvider({ children }: { children: ReactNode }) {
  const [email, setEmail] = useState<string | null>(() => {
    const saved = loadJson<unknown>(KEY, null);
    return typeof saved === 'string' && saved.includes('@') ? saved : null;
  });
  useEffect(() => (email ? saveJson(KEY, email) : removeKey(KEY)), [email]);

  return (
    <CustomerContext.Provider
      value={{ email, remember: (e) => setEmail(e.trim().toLowerCase()), forget: () => setEmail(null) }}
    >
      {children}
    </CustomerContext.Provider>
  );
}

export function useCustomer() {
  const ctx = useContext(CustomerContext);
  if (!ctx) throw new Error('useCustomer must be used inside CustomerProvider');
  return ctx;
}
