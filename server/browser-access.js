export function isLocalUiRequest(req) {
  const origin = req.get("origin");
  const site = req.get("sec-fetch-site");
  return (!origin || origin === `${req.protocol}://${req.get("host")}`) && (!site || site === "same-origin");
}
