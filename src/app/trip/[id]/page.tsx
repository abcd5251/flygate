import { TripClient } from "./TripClient";

/** /trip/[id]?t=<token>: the link in the agent's email (ADR-0005). Rendered on request. */
export default async function TripPage({ params, searchParams }: PageProps<"/trip/[id]">) {
  const { id } = await params;
  const { t } = await searchParams;
  return <TripClient id={id} token={typeof t === "string" ? t : undefined} />;
}
