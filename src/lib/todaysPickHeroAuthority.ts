export type TodaysPickHeroIdentity = {
  fragrance_id: string;
};

export type TodaysPickHeroEnrichmentResult<TCard extends TodaysPickHeroIdentity> = {
  card: TCard;
  enrichmentCard: TCard | null;
  enrichmentAllowed: boolean;
};

export function resolveSignedInTodayHeroEnrichment<TCard extends TodaysPickHeroIdentity>(input: {
  resolvedHero: TCard;
  localWinnerCard: TCard | null;
  localWinnerId: string | null | undefined;
}): TodaysPickHeroEnrichmentResult<TCard> {
  const enrichmentAllowed = Boolean(
    input.localWinnerCard
    && input.localWinnerId
    && input.localWinnerId === input.resolvedHero.fragrance_id
    && input.localWinnerCard.fragrance_id === input.resolvedHero.fragrance_id,
  );

  return {
    card: input.resolvedHero,
    enrichmentCard: enrichmentAllowed ? input.localWinnerCard : null,
    enrichmentAllowed,
  };
}
