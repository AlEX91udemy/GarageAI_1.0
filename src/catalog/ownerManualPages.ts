import { ladaOwnerRecommendations } from "./ladaOwnerManualPages";
import { importOwnerRecommendations } from "./importOwnerManualPages";
import { naOwnerRecommendations } from "./naOwnerManualPages";
export const isOwnerManualRecommendation = (id: string) => /^(?:lada|import|na)-owner-/.test(id);

export function ownerManualRecommendations(...args:Parameters<typeof ladaOwnerRecommendations>) {
  return [...ladaOwnerRecommendations(...args), ...importOwnerRecommendations(...args), ...naOwnerRecommendations(...args)];
}
