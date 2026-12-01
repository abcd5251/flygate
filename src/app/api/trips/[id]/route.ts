import { getTripService, handleGetTrip } from "@/server/trips";

/** A trip's progress; its held flight only with the review link's token (?t=). */
export async function GET(request: Request, { params }: RouteContext<"/api/trips/[id]">) {
  const { id } = await params;
  return handleGetTrip(process.env, getTripService, request, id);
}
