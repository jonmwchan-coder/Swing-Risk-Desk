"""Optional, local-only entitlement diagnostic for Swing Desk. No orders,
account queries, HTTP listener, uploads, paid snapshots or credential changes.
Requires the user's existing TWS API and permitted market data."""
import argparse
import json
import math
import re
import threading
import time
from datetime import datetime, timezone

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbol", help="Exact OCC option symbol, e.g. RDDT270115C00115000")
    parser.add_argument("--port", type=int, choices=(7496, 7497, 4001, 4002), required=True,
                        help="Existing local live/paper TWS or IB Gateway port")
    parser.add_argument("--client-id", type=int, default=7319, help="Unused local market-data client ID")
    parser.add_argument("--delayed", action="store_true", help="Request delayed rather than live data")
    args = parser.parse_args()
    m = re.fullmatch(r"([A-Z][A-Z0-9.\-]{0,10})(\d{6})([CP])(\d{8})", args.symbol)
    if not m or not 1 <= args.client_id <= 999999:
        parser.error("Use an exact standard OCC symbol and unused positive client ID")
    ticker, yymmdd, right, strike_raw = m.groups()
    expiry = "20" + yymmdd
    strike = int(strike_raw) / 1000
    if not strike > 0:
        parser.error("Strike must be positive")
    datetime.strptime(expiry, "%Y%m%d")
    # Use the same installed official client as TWS. No network except loopback.
    from ibapi.client import EClient
    from ibapi.wrapper import EWrapper
    from ibapi.contract import Contract
    import contextlib

    class Probe(EWrapper, EClient):
        def __init__(self):
            EClient.__init__(self, self)
            self.ready, self.done = threading.Event(), threading.Event()
            self.matches, self.models, self.codes = [], [], []
            self.data_type = None

        def nextValidId(self, ignored):
            self.ready.set()

        def contractDetails(self, reqId, details):
            c = details.contract
            if (reqId == 1 and c.secType == "OPT" and c.right == right and
                c.lastTradeDateOrContractMonth[:8] == expiry and c.strike == strike and
                c.symbol == ("SPX" if ticker == "SPXW" else ticker) and
                str(c.multiplier) == "100" and
                (ticker != "SPXW" or c.tradingClass == "SPXW") and
                (c.localSymbol or "").replace(" ", "") == args.symbol):
                self.matches.append(c)

        def contractDetailsEnd(self, reqId):
            if reqId == 1:
                self.done.set()

        def marketDataType(self, reqId, marketDataType):
            if reqId == 2:
                self.data_type = marketDataType

        def tickOptionComputation(self, reqId, tickType, tickAttrib, impliedVol, delta,
                                  optPrice, pvDividend, gamma, vega, theta, undPrice):
            if reqId != 2 or tickType not in (13, 83):
                return
            if not all(math.isfinite(x) and 0 < x < 1e6 for x in (impliedVol, optPrice, undPrice)):
                return
            if impliedVol > 10:
                return
            self.models.append(dict(symbol=args.symbol, tickType=tickType, dataType=self.data_type,
                receivedAt=datetime.now(timezone.utc).isoformat(), ivPct=impliedVol*100,
                modelPremium=optPrice, modelUnderlying=undPrice))
            if len(self.models) > 10:
                self.models.pop(0)

        def error(self, *fields):
            # Older/newer IB API callback signatures differ. Only emit numeric
            # codes, never account identifiers or arbitrary TWS message strings.
            code = fields[2] if len(fields) >= 5 else fields[1] if len(fields) >= 3 else None
            if isinstance(code, int) and len(self.codes) < 40:
                self.codes.append(code)

    p = Probe()
    subscribed = False
    try:
        p.connect("127.0.0.1", args.port, clientId=args.client_id)
        threading.Thread(target=p.run, daemon=True).start()
        if not p.ready.wait(7):
            raise RuntimeError("Local API connection did not become ready")
        c = Contract()
        c.symbol = "SPX" if ticker == "SPXW" else ticker
        c.secType, c.exchange, c.currency = "OPT", "SMART", "USD"
        c.lastTradeDateOrContractMonth, c.right, c.strike, c.multiplier = expiry, right, strike, "100"
        if ticker == "SPXW":
            c.tradingClass = "SPXW"
        p.reqContractDetails(1, c)
        if not p.done.wait(7) or len({x.conId for x in p.matches}) != 1:
            raise RuntimeError("Could not verify one exact standard option")
        p.reqMarketDataType(3 if args.delayed else 1)
        # Streaming only. snapshot=False, regulatorySnapshot=False: do not
        # request a paid regulatory snapshot. Cancel immediately after 8s.
        p.reqMktData(2, p.matches[0], "", False, False, [])
        subscribed = True
        time.sleep(8)
        print(json.dumps({"status": "observed" if p.models else "unavailable",
                          "symbol": args.symbol, "models": p.models, "errorCodes": p.codes,
                          "note": "Receive timestamp, not exchange quote timestamp; theoretical IBKR model, not executable quote."}))
    finally:
        if subscribed:
            with contextlib.suppress(Exception):
                p.cancelMktData(2)
        p.disconnect()

if __name__ == "__main__":
    main()
