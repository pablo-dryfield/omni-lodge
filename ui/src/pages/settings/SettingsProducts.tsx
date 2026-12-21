import { useState } from "react";
import { Stack, Tabs, Title, Text } from "@mantine/core";
import { IconBox, IconFolders } from "@tabler/icons-react";
import ProductsList from "../../components/products/ProductsList";
import ProductGroupsPanel from "../../components/products/ProductGroupsPanel";
import { PageAccessGuard } from "../../components/access/PageAccessGuard";
import { PAGE_SLUGS } from "../../constants/pageSlugs";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { useAppSelector } from "../../store/hooks";

const PAGE_SLUG = PAGE_SLUGS.settingsProducts;

function ProductTabs() {
  const permissions = useModuleAccess("product-catalog");
  const scoped = useAppSelector(state => (state.accessControl.productTypeIds?.length ?? 0) > 0);
  const [groupsOpened, setGroupsOpened] = useState(false);
  if (!permissions.canView || scoped) return <ProductsList />;
  return (
    <Tabs defaultValue="catalog" onChange={tab => { if (tab === "groups") setGroupsOpened(true); }}>
      <Tabs.List mb="md">
        <Tabs.Tab value="catalog" leftSection={<IconBox size={16} />}>Catalogue</Tabs.Tab>
        <Tabs.Tab value="groups" leftSection={<IconFolders size={16} />}>Product groups</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="catalog"><ProductsList /></Tabs.Panel>
      <Tabs.Panel value="groups">
        {groupsOpened && <ProductGroupsPanel readOnly={!permissions.canUpdate} />}
      </Tabs.Panel>
    </Tabs>
  );
}

const SettingsProducts = () => {
  return (
    <PageAccessGuard pageSlug={PAGE_SLUG}>
      <Stack gap="md">
        <div>
          <Title order={3}>Products</Title>
          <Text size="sm" c="dimmed">
            Manage sellable experiences, pricing, availability, and storefront rules.
          </Text>
        </div>
        <ProductTabs />
      </Stack>
    </PageAccessGuard>
  );
};

export default SettingsProducts;
