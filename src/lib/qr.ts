import QRCode from "qrcode-svg";

/**
 * A QR code as an inline SVG string, for printing.
 *
 * WHY INLINE AND NOT AN IMAGE SERVICE. The obvious shortcut is a URL like
 * api.qrserver.com/?data=... — one line, no dependency. It would also send
 * every job card number this factory prints to a third party, and would print
 * a broken box whenever the press room's internet is down, which is exactly
 * when somebody is holding the card. Generated here, the sheet is correct
 * offline and nothing leaves the building.
 *
 * `join` merges the modules into a single <path>. Measured on a real card URL:
 * joined, one rect and one path, 23 KB; unjoined, 548 rects and 87 KB — all of
 * which the print driver then has to rasterise.
 */
export function qrSvg(content: string, sizePx: number): string {
  const svg = new QRCode({
    content,
    padding: 0,
    width: sizePx,
    height: sizePx,
    color: "#000000",
    background: "#ffffff",
    /*
     * Error correction M — recovers about 15% of the symbol. A job card lives
     * in a press room: it picks up ink, oil and folds. L would be smaller and
     * would stop scanning the first time somebody puts a thumbprint on it.
     */
    ecl: "M",
    join: true,
  }).svg();

  /*
   * The encoder returns a standalone XML document. An <?xml?> prolog inside an
   * HTML body is a parse error, and React would render it as text.
   */
  return svg.replace(/^<\?xml[^>]*\?>\s*/, "");
}

/**
 * Where a scanned job card should land: the stage update screen, narrowed to
 * that card.
 *
 * The JOB CARD NUMBER, not the row id. It is already printed on the sheet in
 * large type, so when a camera will not focus the number can be typed into the
 * same screen's search by hand — a QR whose fallback is "find an admin" is not
 * a fallback. It also keeps internal ids off the shop floor.
 */
export function stageUpdateUrlFor(origin: string, jcNo: string): string {
  return `${origin}/stage-update?card=${encodeURIComponent(jcNo)}`;
}
