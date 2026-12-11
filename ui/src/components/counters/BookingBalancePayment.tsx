import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Stack,
  Typography,
} from "@mui/material";
import { IconCash, IconCreditCard, IconRefresh } from "@tabler/icons-react";
import QRCode from "qrcode";
import {
  bookingBalanceApi,
  type BalanceState,
  type PriorCash,
} from "../../api/bookingBalance";
const errorText = (error: unknown) => {
  const e = error as {
    response?: { data?: { message?: unknown } };
    message?: string;
  };
  return typeof e.response?.data?.message === "string"
    ? e.response.data.message
    : (e.message ??
        "Payment status could not be confirmed. Refresh before collecting another payment.");
};
const amount = (n: number) => `PLN ${n.toFixed(2)}`;
export default function BookingBalancePayment({
  bookingId,
  counterId,
  targetGuests,
  priorCash,
  onSettled,
}: {
  bookingId: number;
  counterId: number;
  targetGuests: number;
  priorCash?: PriorCash;
  onSettled: (state: BalanceState) => void;
}) {
  const cardRequest = useRef(crypto.randomUUID()),
    cashRequest = useRef(crypto.randomUUID()),
    settled = useRef(false),
    [qr, setQr] = useState<string | null>(null);
  const cache = useQueryClient(),
    [mutating, setMutating] = useState(false),
    [qrError, setQrError] = useState<string | null>(null);
  const input = { counterId, targetGuests, priorCash };
  const queryKey = [
    "booking-balance",
    bookingId,
    counterId,
    targetGuests,
    priorCash,
  ];
  const state = useQuery({
    queryKey,
    queryFn: () => bookingBalanceApi.quote(bookingId, input),
    refetchInterval: mutating ? false : 5000,
    retry: false,
  });
  const current = state.data;
  useEffect(() => {
    if (!current?.active && current?.history.some(r => r.id === cardRequest.current && ['expired','cancelled'].includes(r.status)))
      cardRequest.current = crypto.randomUUID();
  }, [current]);
  const remember = (data: BalanceState) => cache.setQueryData(queryKey, data);
  const begin = async () => {
    setMutating(true);
    await cache.cancelQueries({ queryKey });
  };
  const finish = () => setMutating(false);
  useEffect(() => {
    if (current?.canCheckIn && !settled.current) {
      settled.current = true;
      onSettled(current);
    }
  }, [current, onSettled]);
  useEffect(() => {
    let keep = true;
    setQr(null);
    setQrError(null);
    if (current?.active?.checkoutUrl)
      void QRCode.toDataURL(current.active.checkoutUrl, {
        width: 280,
        margin: 2,
        errorCorrectionLevel: "M",
      })
        .then((data) => {
          if (keep) setQr(data);
        })
        .catch(() => {
          if (keep)
            setQrError(
              "The QR code could not be displayed. Open the secure payment link instead.",
            );
        });
    return () => {
      keep = false;
    };
  }, [current?.active?.checkoutUrl]);
  const cash = useMutation({
    mutationFn: () =>
      bookingBalanceApi.cash(bookingId, {
        ...input,
        quoteHash: current?.quoteHash,
        requestId: cashRequest.current,
      }),
    onSuccess: remember,
    onMutate: begin,
    onSettled: finish,
  });
  const card = useMutation({
    mutationFn: () =>
      bookingBalanceApi.card(bookingId, {
        ...input,
        quoteHash: current?.quoteHash,
        requestId: cardRequest.current,
      }),
    onSuccess: remember,
    onMutate: begin,
    onSettled: finish,
  });
  const refresh = useMutation({
    mutationFn: () => bookingBalanceApi.refresh(bookingId, input),
    onSuccess: remember,
    onMutate: begin,
    onSettled: finish,
  });
  const cancel = useMutation({
    mutationFn: () => bookingBalanceApi.cancel(bookingId, input),
    onSuccess: (data) => {
      cardRequest.current = crypto.randomUUID();
      remember(data);
    },
    onMutate: begin,
    onSettled: finish,
  });
  const busy =
    cash.isPending || card.isPending || cancel.isPending || refresh.isPending;
  const active = current?.active,
    errors = [
      cash.error,
      card.error,
      cancel.error,
      refresh.error,
      state.error,
    ].filter(Boolean);
  return (
    <Stack
      spacing={2}
      alignItems="center"
      sx={{ width: "100%", maxWidth: 460, mx: "auto", textAlign: "center" }}
    >
      {state.isLoading && <CircularProgress />}
      {state.error && !current && (
        <Button onClick={() => void state.refetch()}>
          Retry loading payment
        </Button>
      )}
      {errors.map((e, i) => (
        <Alert key={i} severity="error" sx={{ width: "100%" }}>
          {errorText(e)}
        </Alert>
      ))}
      {current?.blockedReason && <Alert severity="error">{current.blockedReason}</Alert>}
      {current && (
        <>
          <Typography variant="body1">
            {current.cash.guestQuantity}{" "}
            {current.cash.guestQuantity === 1 ? "guest" : "guests"} checking in
            now
          </Typography>
          <Typography variant="h3" fontWeight={700}>
            {amount(active ? active.total : current.cash.amount)}
          </Typography>
          {active ? (
            <>
              {active.error && <Alert severity="warning">{active.error}</Alert>}
              {qrError ? (
                <>
                  <Alert severity="error">{qrError}</Alert>
                  <Button
                    href={active.checkoutUrl!}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open secure payment
                  </Button>
                </>
              ) : qr && active.checkoutUrl ? (
                <Box
                  component="img"
                  src={qr}
                  alt="Scan to pay the booking balance"
                  sx={{
                    width: "min(100%, 280px)",
                    height: "auto",
                    borderRadius: 1,
                  }}
                />
              ) : active.checkoutUrl ? (
                <CircularProgress />
              ) : null}
              {active.fee > 0 && (
                <Typography variant="body2">
                  Balance {amount(active.amount)} · Card fee{" "}
                  {amount(active.fee)}
                </Typography>
              )}
              <Button
                size="large"
                fullWidth
                variant="contained"
                startIcon={<IconRefresh size={19} />}
                disabled={busy}
                onClick={() => refresh.mutate()}
              >
                Check payment
              </Button>
              {!active.checkoutUrl && !current.blockedReason && (
                <Button fullWidth disabled={busy} onClick={() => card.mutate()}>
                  Retry card link
                </Button>
              )}
              <Button
                fullWidth
                color="inherit"
                disabled={busy}
                onClick={() => cancel.mutate()}
              >
                Cancel card payment · use cash
              </Button>
            </>
          ) : (
            <>
              <Button
                size="large"
                fullWidth
                variant="contained"
                startIcon={<IconCash size={20} />}
                disabled={busy || current.canCheckIn || Boolean(current.blockedReason)}
                onClick={() => cash.mutate()}
              >
                Cash received · {amount(current.cash.amount)}
              </Button>
              {current.cardEnabled && (
                <Button
                  size="large"
                  fullWidth
                  variant="outlined"
                  startIcon={<IconCreditCard size={20} />}
                  disabled={busy || current.canCheckIn || Boolean(current.blockedReason)}
                  onClick={() => card.mutate()}
                >
                  Pay by card · {amount(current.card.total)}
                </Button>
              )}
              {current.cardEnabled && current.card.fee > 0 && (
                <Typography variant="body2">
                  Includes a card fee of {amount(current.card.fee)}
                </Typography>
              )}
            </>
          )}
        </>
      )}
    </Stack>
  );
}
