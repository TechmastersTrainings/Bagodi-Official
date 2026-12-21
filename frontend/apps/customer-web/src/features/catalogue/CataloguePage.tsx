import React, { useState, useEffect, useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@bagodi/authentication";
import styles from "./CataloguePage.module.css";
import { defaultApiClient } from "@bagodi/api-client";
import {
  Product,
  Category,
  Brand,
  PaginatedResponse,
} from "@bagodi/shared-types";
import { FilterSidebar } from "./components/FilterSidebar";
import { ProductCard } from "./components/ProductCard";
import {
  Search,
  X,
  ChevronRight,
  ChevronDown,
  SlidersHorizontal,
  List,
  Check,
} from "lucide-react";
import { useDebounce } from "@bagodi/utilities";

type GridDensity = "list" | "two" | "three" | "four" | "five";

export const CataloguePage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isAuthenticated } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // Read URL query parameters (supporting both category slug and categoryId)
  const categoryParam = searchParams.get("category") || searchParams.get("categoryId") || undefined;
  const brandId = searchParams.get("brandId") || undefined;
  const sizesParam = searchParams.get("sizes") || "";
  const selectedSizes = useMemo(() => (sizesParam ? sizesParam.split(",") : []), [sizesParam]);
  const minPrice = searchParams.get("minPrice") ? Number(searchParams.get("minPrice")) : undefined;
  const maxPrice = searchParams.get("maxPrice") ? Number(searchParams.get("maxPrice")) : undefined;
  const inStockOnly = searchParams.get("inStockOnly") === "true";
  const sortBy = (searchParams.get("sortBy") as "newest" | "price_asc" | "price_desc" | "popular") || "newest";
  const page = parseInt(searchParams.get("page") || "1", 10);
  const initialSearch = searchParams.get("search") || "";

  // UI States
  const [searchInput, setSearchInput] = useState(initialSearch);
  const debouncedSearch = useDebounce(searchInput, 400);
  const [gridDensity, setGridDensity] = useState<GridDensity>("five");
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [saleOnly, setSaleOnly] = useState(searchParams.get("offers") === "true");

  const { data: wishlistEntries = [] } = useQuery<{ productId: string }[]>({
    queryKey: ["customer-wishlist"],
    queryFn: () => defaultApiClient.get<{ productId: string }[]>("/wishlist"),
    enabled: isAuthenticated,
    retry: false,
  });

  const wishlistedIds = useMemo(
    () => wishlistEntries.map((item) => item.productId),
    [wishlistEntries]
  );

  const wishlistToggleMutation = useMutation({
    mutationFn: async ({ id, saved }: { id: string; saved: boolean }) => {
      if (saved) {
        await defaultApiClient.delete(`/wishlist/items/${id}`);
      } else {
        await defaultApiClient.post(`/wishlist/items/${id}`, {});
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customer-wishlist"] });
    },
  });

  // Sync debounced search to URL
  useEffect(() => {
    if (debouncedSearch !== initialSearch) {
      const nextParams = new URLSearchParams(searchParams);
      if (debouncedSearch) {
        nextParams.set("search", debouncedSearch);
      } else {
        nextParams.delete("search");
      }
      nextParams.set("page", "1");
      setSearchParams(nextParams);
    }
  }, [debouncedSearch]);

  // Query Categories from API
  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ["catalogue-categories"],
    queryFn: () => defaultApiClient.get<Category[]>("/categories"),
    staleTime: 1000 * 60 * 10,
    retry: false,
  });

  // Query Brands from API
  const { data: brands = [] } = useQuery<Brand[]>({
    queryKey: ["catalogue-brands"],
    queryFn: () => defaultApiClient.get<Brand[]>("/brands"),
    staleTime: 1000 * 60 * 10,
    retry: false,
  });

  // Active Category resolution
  const activeCategory = useMemo(() => {
    if (!categoryParam) return undefined;
    const catSlug = categoryParam.toLowerCase();
    const aliasMap: Record<string, string> = {
      "men-suiting": "mens-wear",
      "mens-suiting": "mens-wear",
      "men-wear": "mens-wear",
      "women-ethnic": "womens-wear",
      "womens-ethnic": "womens-wear",
      "kids": "kids-wear",
      "kids-festive": "kids-wear",
      "wedding": "blazers",
      "wedding-collection": "blazers",
      "fabrics": "mens-wear",
    };
    const targetSlug = aliasMap[catSlug] || catSlug;
    return categories.find(
      (c) => c.id === categoryParam || c.slug === targetSlug || c.slug === catSlug
    );
  }, [categoryParam, categories]);

  // Query Server Products strictly from Backend
  const {
    data: serverProductData,
    isLoading: isProductsLoading,
  } = useQuery<PaginatedResponse<Product>>({
    queryKey: [
      "catalogue-products",
      categoryParam,
      brandId,
      sizesParam,
      minPrice,
      maxPrice,
      inStockOnly,
      sortBy,
      debouncedSearch,
      page,
    ],
    queryFn: () =>
      defaultApiClient.get<PaginatedResponse<Product>>("/products", {
        params: {
          categoryId: activeCategory?.id || categoryParam,
          brandId,
          sizes: sizesParam ? sizesParam : undefined,
          minPrice,
          maxPrice,
          inStockOnly: inStockOnly ? true : undefined,
          sortBy,
          search: debouncedSearch || undefined,
          page,
          pageSize: 100,
        },
      }),
    retry: false,
  });

  const rawProducts: any[] = Array.isArray(serverProductData?.items)
    ? serverProductData.items
    : Array.isArray(serverProductData)
    ? (serverProductData as unknown as any[])
    : [];

  const allProducts: Product[] = rawProducts.map((p) => ({
    ...p,
    isActive: Boolean(p.isActive ?? (p.status === "active" && p.is_published !== false)),
    isArchived: Boolean(p.isArchived ?? (p.status === "archived")),
    currency: p.currency || "INR",
    basePrice: Number(p.basePrice) || (p.variants?.[0]?.base_price ? Number(p.variants[0].base_price) : 0),
  }));

  const products = useMemo(() => {
    if (!saleOnly) return allProducts;
    return allProducts.filter((p) => {
      const v = p.variants?.[0];
      const price = Number(v ? v.sellingPrice : p.basePrice || 0);
      const mrp = v?.mrp != null ? Number(v.mrp) : 0;
      return mrp > price;
    });
  }, [allProducts, saleOnly]);

  const totalCount = saleOnly ? products.length : (serverProductData?.total ?? products.length);
  const totalPages = serverProductData?.totalPages ?? Math.max(1, Math.ceil(totalCount / 100));

  const updateParam = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(searchParams);
    if (value !== undefined && value !== "") {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    next.set("page", "1");
    setSearchParams(next);
  };

  const handleCategorySelect = (slug?: string) => {
    const next = new URLSearchParams(searchParams);
    if (slug) {
      next.set("category", slug);
      next.delete("categoryId");
    } else {
      next.delete("category");
      next.delete("categoryId");
    }
    next.set("page", "1");
    setSearchParams(next);
  };

  const handleSizeToggle = (size: string) => {
    const nextSizes = selectedSizes.includes(size)
      ? selectedSizes.filter((s) => s !== size)
      : [...selectedSizes, size];
    updateParam("sizes", nextSizes.length > 0 ? nextSizes.join(",") : undefined);
  };

  const handlePriceChange = (min?: number, max?: number) => {
    const next = new URLSearchParams(searchParams);
    if (min !== undefined) next.set("minPrice", String(min));
    else next.delete("minPrice");

    if (max !== undefined) next.set("maxPrice", String(max));
    else next.delete("maxPrice");

    next.set("page", "1");
    setSearchParams(next);
  };

  const handleClearAll = () => {
    setSearchParams(new URLSearchParams());
    setSearchInput("");
    setSaleOnly(false);
  };

  const handleWishlistToggle = (id: string) => {
    if (!isAuthenticated) {
      navigate("/login", { state: { from: "/catalogue" } });
      return;
    }
    wishlistToggleMutation.mutate({ id, saved: wishlistedIds.includes(id) });
  };

  const activeBrandName = brands.find((b) => b.id === brandId || b.slug === brandId)?.name;
  const hasActiveFilters =
    Boolean(activeCategory) ||
    Boolean(activeBrandName) ||
    selectedSizes.length > 0 ||
    inStockOnly ||
    saleOnly ||
    minPrice !== undefined ||
    maxPrice !== undefined ||
    Boolean(debouncedSearch);

  const activeFilterCount =
    (activeCategory ? 1 : 0) +
    (activeBrandName ? 1 : 0) +
    selectedSizes.length +
    (inStockOnly ? 1 : 0) +
    (saleOnly ? 1 : 0) +
    (minPrice !== undefined || maxPrice !== undefined ? 1 : 0) +
    (debouncedSearch ? 1 : 0);

  const gridClassMap: Record<GridDensity, string> = {
    list: styles.gridList,
    two: styles.gridTwo,
    three: styles.gridThree,
    four: styles.gridFour,
    five: styles.gridFive,
  };

  const renderColsIcon = (cols: number) => (
    <span className={styles.dotsIcon} aria-hidden="true">
      {Array.from({ length: cols }).map((_, i) => (
        <span key={i} className={styles.dotCol}>
          <i />
          <i />
        </span>
      ))}
    </span>
  );

  return (
    <div className={styles.modaveShopRoot}>
      {/* 1. Modave Warm Sand Page Title Banner */}
      <section className={styles.pageTitleBanner}>
        <div className={styles.pageTitleInner}>
          <h1 className={styles.pageHeading}>
            {activeCategory ? activeCategory.name : "All Collections"}
          </h1>
          <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
            <Link to="/" className={styles.breadcrumbLink}>
              Homepage
            </Link>
            <ChevronRight size={13} className={styles.breadcrumbSep} />
            <span className={styles.breadcrumbCurrent}>
              {activeCategory ? activeCategory.name : "Shop"}
            </span>
          </nav>
        </div>
      </section>

      {/* 2. Main Shop Container */}
      <section className={styles.shopSection}>
        <div className={styles.container}>
          {/* Modave Shop Control Bar */}
          <div className={styles.shopControlBar} role="toolbar" aria-label="Catalogue Controls">
            <div className={styles.controlLeft}>
              <button
                type="button"
                className={styles.filterToggleBtn}
                onClick={() => setIsFilterDrawerOpen(true)}
                aria-label="Open Filters"
              >
                <SlidersHorizontal size={15} />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className={styles.filterCountBadge}>{activeFilterCount}</span>
                )}
              </button>

              <button
                type="button"
                className={`${styles.saleFilterToggle} ${saleOnly ? styles.saleFilterActive : ""}`}
                onClick={() => setSaleOnly((prev) => !prev)}
                aria-pressed={saleOnly}
              >
                <span className={styles.saleCheckCircle}>
                  {saleOnly && <Check size={11} strokeWidth={2.5} />}
                </span>
                <span>Shop sale items only</span>
              </button>
            </div>

            {/* Center Layout Switcher */}
            <div className={styles.layoutSwitcher} aria-label="Grid layout switcher">
              <button
                type="button"
                className={`${styles.layoutIconBtn} ${gridDensity === "list" ? styles.layoutActive : ""}`}
                onClick={() => setGridDensity("list")}
                aria-label="List view"
                title="List view"
              >
                <List size={17} />
              </button>
              <button
                type="button"
                className={`${styles.layoutIconBtn} ${gridDensity === "two" ? styles.layoutActive : ""}`}
                onClick={() => setGridDensity("two")}
                aria-label="2-column grid"
                title="2 columns"
              >
                {renderColsIcon(2)}
              </button>
              <button
                type="button"
                className={`${styles.layoutIconBtn} ${styles.desktopLayoutOnly} ${gridDensity === "three" ? styles.layoutActive : ""}`}
                onClick={() => setGridDensity("three")}
                aria-label="3-column grid"
                title="3 columns"
              >
                {renderColsIcon(3)}
              </button>
              <button
                type="button"
                className={`${styles.layoutIconBtn} ${styles.desktopLayoutOnly} ${gridDensity === "four" ? styles.layoutActive : ""}`}
                onClick={() => setGridDensity("four")}
                aria-label="4-column grid"
                title="4 columns"
              >
                {renderColsIcon(4)}
              </button>
              <button
                type="button"
                className={`${styles.layoutIconBtn} ${styles.desktopLayoutOnly} ${gridDensity === "five" ? styles.layoutActive : ""}`}
                onClick={() => setGridDensity("five")}
                aria-label="5-column grid"
                title="5 columns"
              >
                {renderColsIcon(5)}
              </button>
            </div>

            {/* Right: Search + Sort Dropdown */}
            <div className={styles.controlRight}>
              <div className={styles.inlineSearchBox}>
                <Search size={14} className={styles.inlineSearchIcon} />
                <input
                  type="text"
                  placeholder="Search..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  className={styles.inlineSearchInput}
                  aria-label="Search products"
                />
                {searchInput && (
                  <button
                    type="button"
                    className={styles.inlineSearchClear}
                    onClick={() => setSearchInput("")}
                    aria-label="Clear search"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className={styles.sortWrap}>
                <span className={styles.sortLabel}>Sort by:</span>
                <div className={styles.sortSelectBox}>
                  <select
                    className={styles.sortSelect}
                    value={sortBy}
                    onChange={(e) => updateParam("sortBy", e.target.value)}
                    aria-label="Sort products"
                  >
                    <option value="popular">Best selling</option>
                    <option value="newest">Newest arrivals</option>
                    <option value="price_asc">Price, low to high</option>
                    <option value="price_desc">Price, high to low</option>
                  </select>
                  <ChevronDown size={14} className={styles.sortChevron} />
                </div>
              </div>
            </div>
          </div>

          {/* Active Filters & Product Count Meta Row */}
          {(hasActiveFilters || totalCount > 0) && (
            <div className={styles.metaFilterRow}>
              <span className={styles.productCountLabel}>
                {totalCount} {totalCount === 1 ? "Product" : "Products"} Found
              </span>

              {hasActiveFilters && (
                <div className={styles.activePillsWrap}>
                  {activeCategory && (
                    <button
                      type="button"
                      className={styles.activePill}
                      onClick={() => handleCategorySelect(undefined)}
                    >
                      <span>{activeCategory.name}</span>
                      <X size={12} />
                    </button>
                  )}
                  {activeBrandName && (
                    <button
                      type="button"
                      className={styles.activePill}
                      onClick={() => updateParam("brandId", undefined)}
                    >
                      <span>{activeBrandName}</span>
                      <X size={12} />
                    </button>
                  )}
                  {selectedSizes.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={styles.activePill}
                      onClick={() => handleSizeToggle(sz)}
                    >
                      <span>Size: {sz}</span>
                      <X size={12} />
                    </button>
                  ))}
                  {saleOnly && (
                    <button
                      type="button"
                      className={styles.activePill}
                      onClick={() => setSaleOnly(false)}
                    >
                      <span>Sale Only</span>
                      <X size={12} />
                    </button>
                  )}
                  <button type="button" className={styles.clearAllBtn} onClick={handleClearAll}>
                    Clear All
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Product Grid */}
          {isProductsLoading ? (
            <div className={gridClassMap[gridDensity]}>
              {[...Array(10)].map((_, i) => (
                <div key={i} className={styles.skeletonCard} />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className={styles.emptyBox}>
              <h2 className={styles.emptyTitle}>No products match your selection</h2>
              <p className={styles.emptyDesc}>
                Try clearing some filters or browsing all BAGODI collections.
              </p>
              <button type="button" className={styles.emptyResetPill} onClick={handleClearAll}>
                Reset All Filters
              </button>
            </div>
          ) : (
            <>
              <div className={gridClassMap[gridDensity]}>
                {products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    isWishlisted={wishlistedIds.includes(product.id)}
                    onWishlistToggle={handleWishlistToggle}
                    layout={gridDensity === "list" ? "list" : "grid"}
                  />
                ))}
              </div>

              {/* Modave Square Pagination */}
              {totalPages > 1 && (
                <nav className={styles.pagination} aria-label="Pagination Navigation">
                  {Array.from({ length: totalPages }).map((_, idx) => {
                    const pNum = idx + 1;
                    return (
                      <button
                        key={pNum}
                        type="button"
                        className={`${styles.pageNumBtn} ${page === pNum ? styles.pageNumActive : ""}`}
                        onClick={() => updateParam("page", String(pNum))}
                      >
                        {pNum}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={styles.pageNumBtn}
                    disabled={page >= totalPages}
                    onClick={() => updateParam("page", String(page + 1))}
                    aria-label="Next page"
                  >
                    <ChevronRight size={16} />
                  </button>
                </nav>
              )}
            </>
          )}
        </div>
      </section>

      {/* 3. Modave Slide-Over Filter Drawer */}
      {isFilterDrawerOpen && (
        <div className={styles.drawerOverlay} onClick={() => setIsFilterDrawerOpen(false)}>
          <aside
            className={styles.filterDrawer}
            onClick={(e) => e.stopPropagation()}
            aria-label="Filter Products"
          >
            <div className={styles.drawerHeader}>
              <h2 className={styles.drawerTitle}>Filters</h2>
              <button
                type="button"
                className={styles.drawerCloseBtn}
                onClick={() => setIsFilterDrawerOpen(false)}
                aria-label="Close filters"
              >
                <X size={20} />
              </button>
            </div>

            <div className={styles.drawerBody}>
              <FilterSidebar
                categories={categories}
                brands={brands}
                selectedCategoryId={activeCategory?.slug || activeCategory?.id}
                selectedBrandId={brandId}
                selectedSizes={selectedSizes}
                minPrice={minPrice}
                maxPrice={maxPrice}
                inStockOnly={inStockOnly}
                onCategorySelect={(slug) => {
                  handleCategorySelect(slug);
                  setIsFilterDrawerOpen(false);
                }}
                onBrandSelect={(id) => updateParam("brandId", id)}
                onSizeToggle={handleSizeToggle}
                onPriceChange={handlePriceChange}
                onInStockToggle={(val) => updateParam("inStockOnly", val ? "true" : undefined)}
                onClearAll={handleClearAll}
              />
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
