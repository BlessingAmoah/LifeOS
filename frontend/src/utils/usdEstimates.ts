import { useQuery } from '@tanstack/react-query';
import api from '../services/api';

interface Rate {
  date: string;
  effective_at: string;
  units_per_usd: Record<string, string>;
}

interface RateLookup {
  source: string;
  provider_configured: boolean;
  rates: Rate[];
}

export function useUsdRates(dates: (string | null | undefined)[], enabled: boolean, reportingDate: string) {
  const keys = [...new Set(dates.flatMap(date => date ? [date.slice(0, 10)] : []))].sort().reverse();
  return useQuery({
    queryKey: ['usd-rates', reportingDate, keys],
    enabled: enabled && keys.length > 0,
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const responses: RateLookup[] = [];
      for (let index = 0; index < keys.length; index += 31) {
        const { data } = await api.post<RateLookup>('/exchange-rates/lookup', { dates: keys.slice(index, index + 31) });
        responses.push(data);
      }
      return {
        source: responses[0]?.source,
        providerConfigured: responses[0]?.provider_configured,
        rates: new Map(responses.flatMap(result => result.rates.map(rate => [rate.date, rate] as const))),
      };
    },
  });
}

export function usdAmount(amount: string | null, unitsPerUsd: string | undefined) {
  const native = amount?.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  const rate = unitsPerUsd?.match(/^(\d+)(?:\.(\d+))?$/);
  if (!native || !rate) return null;
  const [, sign, whole, cents = ''] = native;
  const [, rateWhole, rateFraction = ''] = rate;
  const divisor = BigInt(rateWhole + rateFraction);
  if (divisor <= 0n) return null;
  const numerator = BigInt(whole + cents.padEnd(2, '0')) * (10n ** BigInt(rateFraction.length));
  const rounded = (numerator * 2n + divisor) / (divisor * 2n);
  return `${sign && rounded !== 0n ? '-' : ''}${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}`;
}

export function displayUsd(amount: string | null) {
  if (amount === null) return 'N/A';
  return amount.startsWith('-') ? `-$${amount.slice(1)}` : `$${amount}`;
}

export function datedUsdEstimate(lookup: ReturnType<typeof useUsdRates>, amount: string | null, currency: string, date: string | null) {
  if (currency === 'USD') return null;
  if (!date || amount === null) return 'USD estimate: N/A';
  if (lookup.isFetching && !lookup.data) return 'Loading USD estimate...';
  const rate = lookup.data?.rates.get(date.slice(0, 10));
  const converted = usdAmount(amount, rate?.units_per_usd[currency]);
  if (converted === null || !rate) return 'USD estimate: N/A';
  return `USD estimate: ${displayUsd(converted)} (${lookup.data?.source}, ${rate.effective_at.slice(0, 16).replace('T', ' ')} UTC)`;
}
