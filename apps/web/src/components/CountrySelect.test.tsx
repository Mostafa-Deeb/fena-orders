import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type DeliveryCountry } from '../api';
import { CountryProvider, useCountry } from '../state/country';
import { CountrySelect } from './CountrySelect';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, api: { ...actual.api, countries: vi.fn() } };
});

const countries: DeliveryCountry[] = [
  { code: 'GB', name: 'United Kingdom', currency: 'GBP', vatRateBps: 2000 },
  { code: 'IE', name: 'Ireland', currency: 'EUR', vatRateBps: 2300 },
];

function Selected() {
  return <output>{useCountry().country?.code}</output>;
}

async function renderSelect() {
  render(
    <CountryProvider>
      <CountrySelect />
      <Selected />
    </CountryProvider>,
  );
  const user = userEvent.setup();
  const button = await screen.findByRole('button', { name: /deliver to/i });
  return { user, button };
}

describe('CountrySelect', () => {
  beforeEach(() => vi.mocked(api.countries).mockResolvedValue(countries));

  it('explains inside the open list that the country changes prices and VAT', async () => {
    const { user, button } = await renderSelect();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await user.click(button);
    const list = screen.getByRole('listbox', { name: 'Deliver to' });
    expect(list).toHaveAccessibleDescription(/prices and vat depend on the delivery country\. checkout uses your account’s currency/i);
    expect(screen.getByRole('option', { name: /ireland/i })).toHaveTextContent('€ EUR, prices incl. 23% VAT');
  });

  it('changes the country on click, closes, and remembers it', async () => {
    const { user, button } = await renderSelect();
    expect(screen.getByRole('status')).toHaveTextContent('GB');

    await user.click(button);
    await user.click(screen.getByRole('option', { name: /ireland/i }));

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('IE');
    expect(button).toHaveTextContent('Ireland');
    expect(localStorage.getItem('deliveryCountry')).toBe('"IE"');
  });

  it('works with the keyboard: arrows move, Enter chooses, Escape closes without changing', async () => {
    const { user, button } = await renderSelect();

    await user.click(button);
    expect(screen.getByRole('option', { name: /united kingdom/i })).toHaveFocus(); // starts on the selected one
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('GB');

    await user.click(button);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('IE');
  });

  it('closes when clicking outside', async () => {
    const { user, button } = await renderSelect();
    await user.click(button);
    await user.click(document.body);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
