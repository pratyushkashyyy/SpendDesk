import { z } from "zod";
import { guard } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { readData } from "@/lib/server/read-cache";
import { googleAdsAccounts } from "@/lib/server/google-accounts";
import { GoogleQuotaPause } from "@/lib/server/google-quota";

export async function POST(request: Request) {
  const denied = await guard(request);
  if (denied) return denied;
  try {
    const { group, refresh } = z
      .object({
        group: z.number().int().min(1).max(2147483647),
        refresh: z.boolean().default(false),
      })
      .parse(await request.json());
    const result = await googleAdsAccounts(group, refresh);
    const mapped = await readData(
      "account-store-mapping",
      [],
      () => db()`SELECT id,name,cid FROM stores`,
    );
    return Response.json(
      {
        ...result,
        accounts: result.accounts.map((account) => {
          const store = mapped.find((store) => store.cid === account.cid);
          return {
            ...account,
            ...(store
              ? { mappedStoreId: store.id, mappedStoreName: store.name }
              : {}),
          };
        }),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
    return Response.json(
      {
        error: invalid
          ? "Choose a valid Google email."
          : (error as Error).message,
      },
      { status: invalid ? 400 : error instanceof GoogleQuotaPause ? 429 : 502 },
    );
  }
}
