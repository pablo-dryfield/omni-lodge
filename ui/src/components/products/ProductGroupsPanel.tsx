import { useEffect, useState } from "react";
import { Alert, Button, Center, Loader, Stack } from "@mantine/core";
import { isAxiosError } from "axios";
import { fetchProducts } from "../../actions/productActions";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import axiosInstance from "../../utils/axiosInstance";
import ProductGroupEditor, { type GroupConfig, type GroupPromotion } from "./ProductGroupEditor";

const endpoint = "/product-groups";

// A malformed or duplicate option can break the whole Select. Keep the rest
// of the editor usable and preserve the saved IDs until a clean reload.
function usablePromotions(rows: GroupPromotion[]) {
  return Array.isArray(rows) && rows.every(row =>
    Number.isInteger(row?.id) && row.id > 0 && typeof row.code === "string" &&
    (row.type === "percentage" || row.type === "fixed") && Number.isFinite(row.value) &&
    Array.isArray(row.productIds)) && new Set(rows.map(row => row.id)).size === rows.length;
}

async function saveProductGroups(value: GroupConfig): Promise<GroupConfig> {
  try {
    const response = await axiosInstance.put<GroupConfig>(endpoint, value);
    return response.data;
  } catch (reason) {
    if (isAxiosError(reason)) {
      if (reason.response?.status === 409) {
        throw new Error("Someone else saved a newer version. Copy your changes and reload the page before editing again.");
      }
      const message = reason.response?.data?.message;
      if (typeof message === "string" && message) throw new Error(message);
    }
    throw new Error("Could not confirm the save. Reload the page to check the latest groups.");
  }
}

export default function ProductGroupsPanel({ readOnly }: { readOnly: boolean }) {
  const dispatch = useAppDispatch();
  const catalog = useAppSelector(state => state.products)[0];
  const { canView: canViewPromotions } = useModuleAccess("storefront-promotion-management");
  const [config, setConfig] = useState<GroupConfig | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [promotions, setPromotions] = useState<GroupPromotion[]>();
  const [promotionFailed, setPromotionFailed] = useState(false);
  const [promotionAttempt, setPromotionAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    axiosInstance.get<GroupConfig>(endpoint, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setConfig(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    setPromotions(undefined);
    setPromotionFailed(false);
    if (!canViewPromotions) return;
    const controller = new AbortController();
    axiosInstance.get<{ data: GroupPromotion[] }>("/storefront-promotions", { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (usablePromotions(data?.data)) setPromotions(data.data);
        else setPromotionFailed(true);
      })
      .catch(() => { if (!controller.signal.aborted) setPromotionFailed(true); });
    return () => controller.abort();
  }, [canViewPromotions, promotionAttempt]);

  const products = (catalog.data[0]?.data ?? []).flatMap(product =>
    typeof product.id === "number"
      ? [{ id: product.id, name: product.name || `Product #${product.id}`, isActive: product.status }]
      : []);

  return (
    <Stack gap="sm">
      {failed && (
        <Alert color="red" title="Could not load product groups">
          <Button size="xs" variant="light" onClick={() => setAttempt(n => n + 1)}>Retry</Button>
        </Alert>
      )}
      {catalog.error && (
        <Alert color="red" title="Could not load the product catalogue">
          <Button size="xs" variant="light" onClick={() => dispatch(fetchProducts())}>Refresh products</Button>
        </Alert>
      )}
      {canViewPromotions && promotionFailed && (
        <Alert color="yellow" title="Could not load discount codes">
          You can still edit groups and guest ranges. Saved discounts stay in place.
          <div>
            <Button mt="xs" size="xs" variant="light" onClick={() => setPromotionAttempt(n => n + 1)}>
              Retry discount codes
            </Button>
          </div>
        </Alert>
      )}
      {config ? (
        <ProductGroupEditor products={products} promotions={canViewPromotions ? promotions : undefined}
          value={config} onSave={saveProductGroups}
          readOnly={readOnly || Boolean(catalog.error) || catalog.loading} />
      ) : !failed && <Center mih={180}><Loader variant="dots" /></Center>}
    </Stack>
  );
}
