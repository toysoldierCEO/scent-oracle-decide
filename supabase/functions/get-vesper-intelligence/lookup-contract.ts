export type IntelligenceLookupStatus = "available" | "unavailable";

export type OptionalIntelligenceLookupContract<T> = {
  rows: T[];
  intelligence_lookup_status: IntelligenceLookupStatus;
  intelligence_lookup_error_code: string | null;
};

const SAFE_DATABASE_ERROR_CODE_PATTERN = /^[0-9A-Z]{5}$/;

function sanitizeDatabaseErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || Array.isArray(error)) return null;
  const code = (error as Record<string, unknown>).code;
  if (typeof code !== "string") return null;
  const normalized = code.trim().toUpperCase();
  return SAFE_DATABASE_ERROR_CODE_PATTERN.test(normalized) ? normalized : null;
}

export function resolveOptionalIntelligenceLookup<T>(
  data: T[] | null | undefined,
  error: unknown,
): OptionalIntelligenceLookupContract<T> {
  if (error) {
    return {
      rows: [],
      intelligence_lookup_status: "unavailable",
      intelligence_lookup_error_code: sanitizeDatabaseErrorCode(error),
    };
  }

  return {
    rows: Array.isArray(data) ? data : [],
    intelligence_lookup_status: "available",
    intelligence_lookup_error_code: null,
  };
}
