/* Formulario de publicación de producto con imágenes y validaciones. */
import { supabase } from "../lib/supabaseClient";
import { categories as localCategories } from "../data/categories";
import {
  PRODUCT_IMAGE_MAX_BYTES,
  getProductImageExtension,
  isAllowedProductImageType,
  resizeProductImage,
} from "../lib/imageResize";
import {
  ALL_PRODUCT_LOCATIONS,
  PRODUCT_LOCATION_OPTIONS,
  formatProductLocation,
  normalizeProductLocations,
} from "../lib/productLocation";
import { normalizeProductTitle } from "../lib/productTitle";
import { fetchUserProfile } from "../lib/userProfile";

/* Referencias DOM principales. */
let form = document.getElementById("product-form");
let feedback = document.getElementById("product-feedback");
let submitButton = document.getElementById("product-submit");
let titleInput = document.getElementById("title");
let categorySelect = document.getElementById("category");
let categoryPickerToggle = document.getElementById("category-picker-toggle");
let categoryPickerLabel = document.getElementById("category-picker-label");
let categoryPickerIcon = document.getElementById("category-picker-icon");
let categoryPickerMenu = document.getElementById("category-picker-menu");
let descriptionInput = document.getElementById("description");
let priceInput = document.getElementById("price");
let stockInput = document.getElementById("stock");
let publicationTypeInput = document.getElementById("publication-type");
let publicationTypeHelp = document.getElementById("publication-type-help");
let locationInput = document.getElementById("location");
let locationOptionInputs = Array.from(document.querySelectorAll('input[name="location-option"]'));
let publicPhoneInput = document.getElementById("public-phone");
let publicEmailInput = document.getElementById("public-email");
let deliveryInputs = Array.from(document.querySelectorAll('input[name="delivery"]'));
let pickupAddressWrap = document.getElementById("pickup-address-wrap");
let pickupAddressInput = document.getElementById("pickup-address");
let shippingRatesWrap = document.getElementById("shipping-rates-wrap");
let shippingRatesFields = document.getElementById("shipping-rates-fields");
let imagesInput = document.getElementById("images");
let previewsWrap = document.getElementById("image-previews");
let progressCount = document.getElementById("product-progress-count");
let previewImage = document.getElementById("product-preview-image");
let previewCategory = document.getElementById("product-preview-category");
let previewPrice = document.getElementById("product-preview-price");
let previewTitle = document.getElementById("product-preview-title");
let previewDescription = document.getElementById("product-preview-description");
let previewLocation = document.getElementById("product-preview-location");
let previewDelivery = document.getElementById("product-preview-delivery");
let previewStock = document.getElementById("product-preview-stock");
let previewPublication = document.getElementById("product-preview-publication");
let progressSteps = Array.from(document.querySelectorAll("[data-product-step]"));
let stepPanels = Array.from(document.querySelectorAll("[data-product-panel]"));
let nextButtons = Array.from(document.querySelectorAll("[data-product-next]"));
let prevButtons = Array.from(document.querySelectorAll("[data-product-prev]"));
let successPanel = document.getElementById("product-success");
let newProductButton = document.getElementById("product-new");
let successTitle = document.getElementById("product-success-title");
let successCopy = document.getElementById("product-success-copy");
let successPreviewImage = document.getElementById("product-success-preview-image");
let successPreviewTitle = document.getElementById("product-success-preview-title");
let successPreviewPrice = document.getElementById("product-success-preview-price");
let successPreviewDescription = document.getElementById("product-success-preview-description");
let successPreviewCategory = document.getElementById("product-success-preview-category");
let successPreviewLocation = document.getElementById("product-success-preview-location");
let successPreviewDelivery = document.getElementById("product-success-preview-delivery");
let successPreviewStock = document.getElementById("product-success-preview-stock");
let successPreviewPublication = document.getElementById("product-success-preview-publication");
let categoryDocumentClickBound = false;
let editingProductId = "";
let existingImageUrl = "";
let shippingRateDraft = {};

/* Límites y configuración de imágenes. */
const MAX_FILES = 1;
const MAX_TOTAL_BYTES = PRODUCT_IMAGE_MAX_BYTES;
const MAX_IMAGE_BYTES = PRODUCT_IMAGE_MAX_BYTES;
const IMAGE_BUCKET = "product-images";
let previewUrls = [];
let currentStep = 0;
let activeSession = null;
const CATEGORY_TONES = ["green", "blue", "orange", "mint", "violet", "teal", "amber", "rose"];
// El selector de Vender comparte exactamente el catálogo visible en Comprar.
// Las filas remotas aportan su ID; el nombre, ícono y orden vienen de la fuente canónica.
const CANONICAL_CATEGORY_SLUGS = localCategories.map((category) => category.slug);
const normalizeCategoryKey = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-");

/* Feedback visual centralizado. */
const setFeedback = (message) => {
  if (feedback) feedback.textContent = message;
};

/* Completa y fija teléfono/email usando datos reales del usuario. */
const hydrateContactFields = (session) => {
  if (!publicPhoneInput || !publicEmailInput || !pickupAddressInput) return;
  const profile = session?.profile ?? {};
  const phone = String(profile.phone ?? "").trim();
  const email = String(session?.user?.email ?? "").trim();
  const address = String(profile.address ?? "").trim();

  publicPhoneInput.value = phone;
  publicEmailInput.value = email;
  pickupAddressInput.value = address;
};

/* Habilita/deshabilita todos los campos del formulario de publicación. */
const setFormDisabled = (isDisabled) => {
  if (!form) return;
  const elements = form.querySelectorAll("input, select, textarea, button");
  elements.forEach((element) => {
    if (!(element instanceof HTMLElement)) return;
    if ("disabled" in element) {
      element.disabled = isDisabled;
    }
  });
};

/* Vuelve a vincular elementos tras navegación de Astro. */
const bindFormElements = () => {
  form = document.getElementById("product-form");
  feedback = document.getElementById("product-feedback");
  submitButton = document.getElementById("product-submit");
  titleInput = document.getElementById("title");
  categorySelect = document.getElementById("category");
  categoryPickerToggle = document.getElementById("category-picker-toggle");
  categoryPickerLabel = document.getElementById("category-picker-label");
  categoryPickerIcon = document.getElementById("category-picker-icon");
  categoryPickerMenu = document.getElementById("category-picker-menu");
  descriptionInput = document.getElementById("description");
  priceInput = document.getElementById("price");
  stockInput = document.getElementById("stock");
  publicationTypeInput = document.getElementById("publication-type");
  publicationTypeHelp = document.getElementById("publication-type-help");
  locationInput = document.getElementById("location");
  locationOptionInputs = Array.from(document.querySelectorAll('input[name="location-option"]'));
  publicPhoneInput = document.getElementById("public-phone");
  publicEmailInput = document.getElementById("public-email");
  deliveryInputs = Array.from(document.querySelectorAll('input[name="delivery"]'));
  pickupAddressWrap = document.getElementById("pickup-address-wrap");
  pickupAddressInput = document.getElementById("pickup-address");
  shippingRatesWrap = document.getElementById("shipping-rates-wrap");
  shippingRatesFields = document.getElementById("shipping-rates-fields");
  imagesInput = document.getElementById("images");
  previewsWrap = document.getElementById("image-previews");
  progressCount = document.getElementById("product-progress-count");
  previewImage = document.getElementById("product-preview-image");
  previewCategory = document.getElementById("product-preview-category");
  previewPrice = document.getElementById("product-preview-price");
  previewTitle = document.getElementById("product-preview-title");
  previewDescription = document.getElementById("product-preview-description");
  previewLocation = document.getElementById("product-preview-location");
  previewDelivery = document.getElementById("product-preview-delivery");
  previewStock = document.getElementById("product-preview-stock");
  previewPublication = document.getElementById("product-preview-publication");
  progressSteps = Array.from(document.querySelectorAll("[data-product-step]"));
  stepPanels = Array.from(document.querySelectorAll("[data-product-panel]"));
  nextButtons = Array.from(document.querySelectorAll("[data-product-next]"));
  prevButtons = Array.from(document.querySelectorAll("[data-product-prev]"));
  successPanel = document.getElementById("product-success");
  newProductButton = document.getElementById("product-new");
  successTitle = document.getElementById("product-success-title");
  successCopy = document.getElementById("product-success-copy");
  successPreviewImage = document.getElementById("product-success-preview-image");
  successPreviewTitle = document.getElementById("product-success-preview-title");
  successPreviewPrice = document.getElementById("product-success-preview-price");
  successPreviewDescription = document.getElementById("product-success-preview-description");
  successPreviewCategory = document.getElementById("product-success-preview-category");
  successPreviewLocation = document.getElementById("product-success-preview-location");
  successPreviewDelivery = document.getElementById("product-success-preview-delivery");
  successPreviewStock = document.getElementById("product-success-preview-stock");
  successPreviewPublication = document.getElementById("product-success-preview-publication");
};

/* Carga únicamente las categorías canónicas desde Supabase, en el orden de Compra. */
const loadCategories = async () => {
  if (!categorySelect) return;
  categorySelect.innerHTML = "";
  if (categoryPickerMenu) categoryPickerMenu.innerHTML = "";
  if (categoryPickerLabel) categoryPickerLabel.textContent = "Elegí una categoría";
  if (categoryPickerIcon instanceof HTMLImageElement) categoryPickerIcon.src = "/icons/destacado.svg";
  setFeedback("Cargando categorías...");
  try {
    const { data, error } = await supabase
      .from("categories")
      .select("id,name,slug,icon")
      .in("slug", CANONICAL_CATEGORY_SLUGS);
    if (error || !data) {
      setFeedback("No se pudieron cargar las categorías.");
      return;
    }

    const canonicalCategories = normalizeCategories(data);
    if (canonicalCategories.length !== localCategories.length) {
      setFeedback("El catálogo de categorías necesita actualizarse. Ejecutá la migración de consolidación en Supabase.");
      return;
    }

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Elegí una categoría";
    categorySelect.appendChild(placeholder);
    canonicalCategories.forEach((category) => {
      const option = document.createElement("option");
      option.value = category.id;
      option.textContent = category.name;
      option.dataset.slug = category.slug ?? "";
      categorySelect.appendChild(option);
    });
    renderCategoryPicker(canonicalCategories);
    updatePublisherUi();
    setFeedback("");
  } catch {
    setFeedback("No se pudieron cargar las categorías.");
  }
};

const closeCategoryPicker = () => {
  if (!categoryPickerMenu || !categoryPickerToggle) return;
  categoryPickerMenu.classList.add("ab-is-hidden");
  categoryPickerToggle.setAttribute("aria-expanded", "false");
};

const normalizeCategories = (categories) => {
  const rowsBySlug = new Map(
    (Array.isArray(categories) ? categories : []).map((category) => [
      normalizeCategoryKey(category?.slug || category?.name),
      category,
    ]),
  );

  return localCategories.flatMap((canonicalCategory, index) => {
    const row = rowsBySlug.get(canonicalCategory.slug);
    if (!row?.id) return [];
    return [{
      ...row,
      name: canonicalCategory.name,
      slug: canonicalCategory.slug,
      icon: canonicalCategory.icon,
      menuArtwork: canonicalCategory.menuArtwork,
      tone: CATEGORY_TONES[index % CATEGORY_TONES.length],
    }];
  });
};

const openCategoryPicker = () => {
  if (!categoryPickerMenu || !categoryPickerToggle) return;
  categoryPickerMenu.classList.remove("ab-is-hidden");
  categoryPickerToggle.setAttribute("aria-expanded", "true");
};

const toggleCategoryPicker = (event) => {
  event?.stopPropagation();
  if (!categoryPickerMenu) return;
  if (categoryPickerMenu.classList.contains("ab-is-hidden")) {
    openCategoryPicker();
    return;
  }
  closeCategoryPicker();
};

const onDocumentClick = (event) => {
  const picker = categoryPickerToggle?.closest("[data-category-picker]");
  if (picker && event.target instanceof Node && picker.contains(event.target)) return;
  closeCategoryPicker();
};

const selectCategory = (categoryId) => {
  if (!categorySelect) return;
  categorySelect.value = String(categoryId ?? "");
  const selectedName = getCategoryName();
  if (categoryPickerLabel) categoryPickerLabel.textContent = selectedName || "Elegí una categoría";
  const selectedOption = categoryPickerMenu?.querySelector(`[data-category-option="${CSS.escape(categorySelect.value)}"]`);
  if (categoryPickerIcon instanceof HTMLImageElement) {
    categoryPickerIcon.src = selectedOption?.dataset.categoryIcon || "/icons/destacado.svg";
  }
  categoryPickerMenu?.querySelectorAll("[data-category-option]").forEach((option) => {
    option.classList.toggle("is-active", option.dataset.categoryOption === categorySelect.value);
    option.setAttribute("aria-selected", option.dataset.categoryOption === categorySelect.value ? "true" : "false");
  });
  closeCategoryPicker();
  categorySelect.dispatchEvent(new Event("change", { bubbles: true }));
  updatePublisherUi();
};

const renderCategoryPicker = (categories) => {
  if (!categoryPickerMenu) return;
  categoryPickerMenu.innerHTML = "";
  (Array.isArray(categories) ? categories : [])
    .filter((category) => Boolean(category?.menuArtwork))
    .forEach((category) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "ab-category-picker__option ab-category-picker__option--artwork";
    option.dataset.categoryOption = String(category?.id ?? "");
    option.dataset.categoryIcon = String(category?.icon ?? "/icons/destacado.svg");
    option.dataset.categoryArtwork = String(category?.menuArtwork ?? "");
    option.dataset.tone = String(category?.tone ?? "green");
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", "false");
    option.setAttribute("aria-label", String(category?.name ?? "Categoría"));
    const artwork = document.createElement("img");
    artwork.className = "ab-category-picker__option-artwork";
    artwork.src = String(category?.menuArtwork ?? "");
    artwork.alt = "";
    artwork.setAttribute("aria-hidden", "true");
    option.appendChild(artwork);
    option.addEventListener("click", (event) => {
      event.stopPropagation();
      selectCategory(category?.id);
    });
      categoryPickerMenu.appendChild(option);
    });
};

/* Requiere sesión activa para publicar. */
const ensureSession = async () => {
  const { data } = await supabase.auth.getSession();
  if (data?.session?.user) {
    return {
      ...data.session,
      profile: await fetchUserProfile(data.session.user),
    };
  }
  const { data: userData } = await supabase.auth.getUser();
  if (userData?.user) {
    return {
      user: userData.user,
      profile: await fetchUserProfile(userData.user),
    };
  }
  window.location.href = "/login?returnTo=/vender/productos";
  return null;
};

/* Resuelve un nombre visible para el vendedor. */
const resolveSellerName = (session) => {
  const firstName = String(session?.profile?.first_name ?? "").trim();
  if (firstName) return firstName;
  const email = String(session?.user?.email ?? "").trim();
  if (!email) return null;
  return email.split("@")[0] || email;
};

/* Parsea el precio a número válido. */
const parsePrice = (value) => {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
};

const parseStock = (value) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 100 ? parsed : null;
};

const getAccessToken = async () => {
  const { data } = await supabase.auth.getSession();
  return String(data?.session?.access_token ?? "").trim();
};

const requestProductApi = async (path, options = {}) => {
  const token = await getAccessToken();
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(options.headers ?? {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(payload?.error ?? "No se pudo guardar la publicación."));
  return payload;
};

const hydrateEditProduct = async () => {
  const productId = new URLSearchParams(window.location.search).get("edit")?.trim() ?? "";
  if (!productId) {
    editingProductId = "";
    existingImageUrl = "";
    return;
  }
  try {
    const payload = await requestProductApi(`/api/products/${encodeURIComponent(productId)}`);
    const product = payload?.product;
    if (!product) throw new Error("Publicación no encontrada.");
    editingProductId = productId;
    existingImageUrl = String(product.image_url ?? "").trim();
    if (titleInput) titleInput.value = product.title ?? "";
    if (descriptionInput) descriptionInput.value = product.description ?? "";
    if (priceInput) priceInput.value = String(product.price ?? "");
    if (stockInput) stockInput.value = String(product.stock ?? 1);
    if (publicationTypeInput) {
      publicationTypeInput.value = product.publication_type ?? "permanent";
      publicationTypeInput.disabled = true;
    }
    if (imagesInput) imagesInput.required = false;
    const productLocations = normalizeProductLocations(product.locations, product.location);
    locationOptionInputs.forEach((input) => {
      input.checked = input.value === ALL_PRODUCT_LOCATIONS
        ? productLocations.length === PRODUCT_LOCATION_OPTIONS.length
        : productLocations.includes(input.value);
    });
    shippingRateDraft = product.shipping_rates && typeof product.shipping_rates === "object"
      ? { ...product.shipping_rates }
      : {};
    syncLocationSelection();
    deliveryInputs.forEach((input) => { input.checked = Array.isArray(product.delivery_methods) && product.delivery_methods.includes("envio"); });
    selectCategory(product.category_id);
    if (previewImage && existingImageUrl) previewImage.src = existingImageUrl;
    if (submitButton) submitButton.textContent = "Guardar cambios";
    updatePickupAddressVisibility();
    renderShippingRateFields();
    updatePublisherUi();
  } catch (error) {
    setFeedback(error instanceof Error ? error.message : "No se pudo cargar la publicación.");
    setFormDisabled(true);
  }
};

const formatPrice = (value) => {
  const price = parsePrice(value);
  if (!price) return "$0 ARS";
  return `$${price.toLocaleString("es-AR")} ARS`;
};

/* La publicación ofrece una sola modalidad: retiro por defecto o envío. */
const hasShippingSelected = () =>
  deliveryInputs.some((input) => input.checked && input.value === "envio");

const collectDeliveryMethods = () =>
  [hasShippingSelected() ? "envio" : "retiro"];

const getCategoryName = () => {
  const selected = categorySelect?.selectedOptions?.[0];
  return String(selected?.textContent ?? "").trim();
};

const getDeliveryLabel = () => {
  return hasShippingSelected() ? "Envío" : "Retiro en domicilio";
};

/* Esta información es visible sólo durante la publicación del vendedor. */
const getPublicationLabel = () => {
  return publicationTypeInput?.value === "monthly"
    ? "Mensual · ARS 2.000 por 30 días"
    : "Permanente · comisión Anuborns 1,5% por venta";
};

/* Restablece la única elección opcional: ofrecer envío. */
const resetDeliverySelection = () => {
  deliveryInputs.forEach((input) => {
    input.checked = false;
  });
};

/* Mantiene una sola ubicación o la cobertura conjunta de las tres ciudades. */
const syncLocationSelection = (changedInput = null) => {
  const allInput = locationOptionInputs.find((input) => input.value === ALL_PRODUCT_LOCATIONS);
  const cityInputs = locationOptionInputs.filter((input) => input.value !== ALL_PRODUCT_LOCATIONS);
  const allWasUnchecked = changedInput === allInput && !allInput?.checked;

  if (allInput?.checked) {
    cityInputs.forEach((input) => {
      input.checked = true;
      input.disabled = true;
      input.closest(".ab-location-option")?.classList.add("is-included");
    });
    if (locationInput) locationInput.value = ALL_PRODUCT_LOCATIONS;
  } else {
    cityInputs.forEach((input) => {
      input.disabled = false;
      input.closest(".ab-location-option")?.classList.remove("is-included");
    });
    if (allWasUnchecked) {
      cityInputs.forEach((input) => {
        input.checked = false;
      });
    }
    const selectedCities = cityInputs.filter((input) => input.checked);
    if (locationInput) {
      locationInput.value = selectedCities.length === cityInputs.length
        ? ALL_PRODUCT_LOCATIONS
        : selectedCities[0]?.value ?? "";
    }
  }

  renderShippingRateFields();
  updatePublisherUi();
};

const resetLocationSelection = () => {
  shippingRateDraft = {};
  locationOptionInputs.forEach((input) => {
    input.checked = false;
    input.disabled = false;
    input.closest(".ab-location-option")?.classList.remove("is-included");
  });
  if (locationInput) locationInput.value = "";
};

const onLocationChange = (event) => {
  syncLocationSelection(event.currentTarget);
};

/* Cobertura efectiva: "Todas" se guarda como las tres ciudades, aunque la UI use una tarifa única. */
const getSelectedLocations = () => {
  const selected = locationOptionInputs
    .filter((input) => input.value !== ALL_PRODUCT_LOCATIONS && input.checked)
    .map((input) => input.value);
  return normalizeProductLocations(selected);
};

const rememberShippingRateDraft = () => {
  shippingRatesFields?.querySelectorAll("input[data-shipping-rate]").forEach((input) => {
    shippingRateDraft[input.dataset.shippingRate] = input.value;
  });
};

/* Dibuja una tarifa compartida para las tres ciudades o una por cada cobertura parcial. */
const renderShippingRateFields = () => {
  if (!shippingRatesWrap || !shippingRatesFields) return;
  rememberShippingRateDraft();
  const locations = getSelectedLocations();
  const usesSharedRate = locations.length === PRODUCT_LOCATION_OPTIONS.length;
  shippingRatesWrap.classList.toggle("ab-is-hidden", !hasShippingSelected());
  shippingRatesFields.replaceChildren();
  if (!hasShippingSelected() || locations.length === 0) return;

  const fields = usesSharedRate
    ? [{ key: ALL_PRODUCT_LOCATIONS, label: "Todas las ciudades" }]
    : PRODUCT_LOCATION_OPTIONS.filter((option) => locations.includes(option.value)).map((option) => ({ key: option.value, label: option.label }));
  fields.forEach(({ key, label }) => {
    const labelElement = document.createElement("label");
    labelElement.textContent = `Envío a ${label} (ARS)`;
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.max = "5000";
    input.step = "1";
    input.required = true;
    input.dataset.shippingRate = key;
    input.value = String(shippingRateDraft[key] ?? (key === ALL_PRODUCT_LOCATIONS ? shippingRateDraft[locations[0]] ?? "" : ""));
    input.addEventListener("input", () => { shippingRateDraft[key] = input.value; });
    labelElement.append(input);
    shippingRatesFields.append(labelElement);
  });
};

const collectShippingRates = () => {
  rememberShippingRateDraft();
  const locations = getSelectedLocations();
  const shared = Number(shippingRateDraft[ALL_PRODUCT_LOCATIONS]);
  return Object.fromEntries(locations.map((location) => {
    const direct = Number(shippingRateDraft[location]);
    const amount = Number.isFinite(direct) && shippingRateDraft[location] !== "" ? direct : shared;
    return [location, amount];
  }));
};

const hasValidShippingRates = () => {
  if (!hasShippingSelected()) return true;
  const locations = getSelectedLocations();
  const rates = collectShippingRates();
  return locations.length > 0 && locations.every((location) => {
    const value = Number(rates[location]);
    return Number.isFinite(value) && value >= 0 && value <= 5000;
  });
};

/* La dirección de retiro sólo corresponde a la modalidad de retiro. */
const updatePickupAddressVisibility = () => {
  if (!pickupAddressWrap || !pickupAddressInput) return;
  const isPickup = !hasShippingSelected();
  pickupAddressWrap.classList.toggle("ab-is-hidden", !isPickup);
  pickupAddressInput.required = isPickup;
  renderShippingRateFields();
};

/* Evita listeners duplicados. */
const bindOnce = (element, key, eventName, handler) => {
  if (!element) return;
  const flag = `abBound${key}`;
  if (element.dataset[flag]) return;
  element.addEventListener(eventName, handler);
  element.dataset[flag] = "true";
};

/* Manejador de imágenes: valida y genera previews. */
const onImagesChange = () => {
  const files = collectImages();
  const error = validateImages(files);
  if (error) {
    clearPreviews();
    setFeedback(error);
    updatePublisherUi();
    return;
  }
  setFeedback("");
  renderPreviews(files);
  updatePublisherUi();
};

/* Manejador de entrega. */
const onDeliveryChange = () => {
  updatePickupAddressVisibility();
  updatePublisherUi();
};

const onFieldInput = () => {
  if (categoryPickerLabel && categorySelect) {
    categoryPickerLabel.textContent = getCategoryName() || "Elegí una categoría";
  }
  updatePublisherUi();
  if (publicationTypeHelp && publicationTypeInput) {
    publicationTypeHelp.textContent = publicationTypeInput.value === "monthly"
      ? "Se habilita durante 30 días después de abonar ARS 2.000."
      : "La publicación permanente no vence y aplica la comisión por venta.";
  }
};

const onNextStep = () => {
  if (!validateStep(currentStep)) return;
  showStep(currentStep + 1);
};

const onPreviousStep = () => {
  showStep(currentStep - 1);
};

const onNewProduct = () => {
  if (!form) return;
  editingProductId = "";
  existingImageUrl = "";
  window.history.replaceState({}, "", "/vender/productos");
  form.reset();
  if (publicationTypeInput) publicationTypeInput.disabled = false;
  if (imagesInput) imagesInput.required = true;
  if (submitButton) submitButton.textContent = "Publicar producto";
  clearPreviews();
  resetDeliverySelection();
  resetLocationSelection();
  if (activeSession) hydrateContactFields(activeSession);
  if (successPanel) successPanel.classList.add("ab-is-hidden");
  form.classList.remove("ab-is-hidden");
  if (categoryPickerLabel) categoryPickerLabel.textContent = "Elegí una categoría";
  if (categoryPickerIcon instanceof HTMLImageElement) categoryPickerIcon.src = "/icons/destacado.svg";
  categoryPickerMenu?.querySelectorAll("[data-category-option]").forEach((option) => {
    option.classList.remove("is-active");
    option.setAttribute("aria-selected", "false");
  });
  showStep(0);
  updatePickupAddressVisibility();
  updatePublisherUi();
  setFeedback("");
};

/* Manejador de envío del formulario. */
const onSubmit = (event) => {
  event.preventDefault();
  submitProduct();
};

/* Inicializa el formulario y sus listeners. */
const initProductForm = () => {
  bindFormElements();
  if (!form || !categorySelect) return;
  setFormDisabled(true);
  setFeedback("Validando sesión...");
  ensureSession().then((session) => {
    if (!session) return;
    hydrateContactFields(session);
    setFormDisabled(false);
    syncLocationSelection();
    const hasPhone = String(publicPhoneInput?.value ?? "").trim().length > 0;
    const hasEmail = String(publicEmailInput?.value ?? "").trim().length > 0;
    const hasAddress = String(pickupAddressInput?.value ?? "").trim().length > 0;
    if (!hasPhone || !hasEmail || !hasAddress) {
      if (submitButton instanceof HTMLButtonElement) {
        submitButton.disabled = true;
      }
      setFeedback("Completá teléfono, email y dirección en Mi perfil para poder publicar.");
      return;
    }
    activeSession = session;
    if (submitButton instanceof HTMLButtonElement) {
      submitButton.disabled = false;
    }
    loadCategories().then(hydrateEditProduct);
    updatePickupAddressVisibility();
    updatePublisherUi();
    bindOnce(imagesInput, "ImagesChange", "change", onImagesChange);
    [titleInput, categorySelect, descriptionInput, priceInput, stockInput, publicationTypeInput, pickupAddressInput]
      .forEach((element) => {
        bindOnce(element, "PublisherInput", "input", onFieldInput);
        bindOnce(element, "PublisherChange", "change", onFieldInput);
      });
    deliveryInputs.forEach((input) => bindOnce(input, "DeliveryChange", "change", onDeliveryChange));
    locationOptionInputs.forEach((input) => bindOnce(input, "LocationChange", "change", onLocationChange));
    bindOnce(categoryPickerToggle, "CategoryToggle", "click", toggleCategoryPicker);
    if (!categoryDocumentClickBound) {
      document.addEventListener("click", onDocumentClick);
      categoryDocumentClickBound = true;
    }
    nextButtons.forEach((button) => bindOnce(button, "NextStep", "click", onNextStep));
    prevButtons.forEach((button) => bindOnce(button, "PreviousStep", "click", onPreviousStep));
    bindOnce(newProductButton, "NewProduct", "click", onNewProduct);
    bindOnce(form, "Submit", "submit", onSubmit);
    showStep(currentStep);
    setFeedback("");
  });
};

/* Conserva la selección para poder informar formatos no admitidos. */
const collectImages = () => {
  const files = Array.from(imagesInput?.files ?? []);
  if (files.length === 0) return [];
  return files.filter(Boolean);
};

/* Valida cantidad y tamaño de imágenes. */
const validateImages = (files) => {
  if (files.length > MAX_FILES) {
    return "Podés subir solo 1 foto.";
  }
  if (files.some((file) => !isAllowedProductImageType(file?.type))) {
    return "La foto debe estar en formato JPG, JPEG, PNG o WebP.";
  }
  const totalSize = files.reduce((sum, file) => sum + (file.size ?? 0), 0);
  if (totalSize > MAX_TOTAL_BYTES) {
    return "La foto supera los 20MB. Elegí una imagen más liviana.";
  }
  if (files.some((file) => (file.size ?? 0) > MAX_IMAGE_BYTES)) {
    return "La foto supera los 20MB. Elegí una imagen más liviana.";
  }
  return "";
};

/* Limpia previews previos. */
const clearPreviews = () => {
  previewUrls.forEach((url) => URL.revokeObjectURL(url));
  previewUrls = [];
  if (previewsWrap) previewsWrap.innerHTML = "";
};

/* Renderiza previews de imágenes. */
const renderPreviews = (files) => {
  if (!previewsWrap) return;
  clearPreviews();
  files.forEach((file) => {
    const url = URL.createObjectURL(file);
    previewUrls.push(url);
    const item = document.createElement("div");
    item.className = "ab-upload-preview";
    const img = document.createElement("img");
    img.src = url;
    img.alt = file.name || "Imagen";
    item.appendChild(img);
    previewsWrap.appendChild(item);
  });
  if (previewImage && previewUrls[0]) {
    previewImage.src = previewUrls[0];
  }
};

const setStepState = (key, isComplete) => {
  const step = progressSteps.find((item) => item.dataset.productStep === String(key));
  if (!step) return;
  step.classList.toggle("is-complete", isComplete);
};

const setActiveStepState = (key, isActive) => {
  const step = progressSteps.find((item) => item.dataset.productStep === String(key));
  if (!step) return;
  step.classList.toggle("is-active", isActive);
};

const showStep = (stepIndex) => {
  if (stepPanels.length === 0) return;
  currentStep = Math.max(0, Math.min(stepIndex, stepPanels.length - 1));
  stepPanels.forEach((panel) => {
    panel.classList.toggle("ab-is-hidden", panel.dataset.productPanel !== String(currentStep));
  });
  updatePublisherUi();
};

const getStepStates = () => {
  const title = String(titleInput?.value ?? "").trim();
  const description = String(descriptionInput?.value ?? "").trim();
  const price = parsePrice(priceInput?.value);
  const stock = parseStock(stockInput?.value);
  const location = String(locationInput?.value ?? "").trim();
  const publicPhone = String(publicPhoneInput?.value ?? "").trim();
  const publicEmail = String(publicEmailInput?.value ?? "").trim();
  const pickupAddress = String(pickupAddressInput?.value ?? "").trim();
  const imageError = validateImages(collectImages());

  return [
    Boolean(title && String(categorySelect?.value ?? "").trim()),
    Boolean(description),
    Boolean(price && stock && (editingProductId || collectImages().length > 0) && !imageError),
    Boolean(location && publicPhone && publicEmail),
    Boolean((hasShippingSelected() && hasValidShippingRates()) || pickupAddress),
  ];
};

const validateStep = (stepIndex) => {
  const title = String(titleInput?.value ?? "").trim();
  const categoryId = String(categorySelect?.value ?? "").trim();
  const description = String(descriptionInput?.value ?? "").trim();
  const price = parsePrice(priceInput?.value);
  const stock = parseStock(stockInput?.value);
  const location = String(locationInput?.value ?? "").trim();
  const publicPhone = String(publicPhoneInput?.value ?? "").trim();
  const publicEmail = String(publicEmailInput?.value ?? "").trim();
  const pickupAddress = String(pickupAddressInput?.value ?? "").trim();
  const images = collectImages();
  const imageError = validateImages(images);

  if (stepIndex === 0 && !title) {
    setFeedback("El nombre del producto es obligatorio.");
    return false;
  }
  if (stepIndex === 0 && !categoryId) {
    setFeedback("Seleccioná una categoría.");
    return false;
  }
  if (stepIndex === 1 && !description) {
    setFeedback("La descripción es obligatoria.");
    return false;
  }
  if (stepIndex === 2 && !price) {
    setFeedback("Ingresá un precio válido.");
    return false;
  }
  if (stepIndex === 2 && !stock) {
    setFeedback("El stock debe estar entre 1 y 100.");
    return false;
  }
  if (stepIndex === 2 && images.length === 0 && !editingProductId) {
    setFeedback("Subí una imagen del producto.");
    return false;
  }
  if (stepIndex === 2 && imageError) {
    setFeedback(imageError);
    return false;
  }
  if (stepIndex === 3 && !location) {
    setFeedback("Seleccioná una ubicación.");
    return false;
  }
  if (stepIndex === 3 && !publicPhone) {
    setFeedback("Ingresá un teléfono público.");
    return false;
  }
  if (stepIndex === 3 && !publicEmail) {
    setFeedback("Ingresá un email público.");
    return false;
  }
  if (stepIndex === 4 && hasShippingSelected() && !hasValidShippingRates()) {
    setFeedback("Indicá un costo de envío entre $0 y $5.000 para cada ciudad seleccionada.");
    return false;
  }
  if (stepIndex === 4 && !hasShippingSelected() && !pickupAddress) {
    setFeedback("Ingresá la dirección.");
    return false;
  }
  setFeedback("");
  return true;
};

const updatePublisherUi = () => {
  const description = String(descriptionInput?.value ?? "").trim();
  const category = getCategoryName();
  const location = String(locationInput?.value ?? "").trim();
  const hasImage = collectImages().length > 0;
  const stepStates = getStepStates();
  const total = stepPanels.length || stepStates.length || 1;
  const visibleStep = Math.min(currentStep + 1, total);

  stepStates.forEach((isComplete, index) => {
    setStepState(index, isComplete || index < currentStep);
    setActiveStepState(index, index === currentStep);
  });
  if (progressCount) progressCount.setAttribute("aria-label", `Paso ${visibleStep} de ${total}`);

  if (previewTitle) previewTitle.textContent = normalizeProductTitle(titleInput?.value) || "Nombre del producto";
  if (previewCategory) previewCategory.textContent = category || "Sin categoría";
  if (previewPrice) previewPrice.textContent = formatPrice(priceInput?.value);
  if (previewDescription) {
    previewDescription.textContent = description || "La descripción va apareciendo mientras cargás.";
  }
  if (previewLocation) previewLocation.textContent = formatProductLocation(location, "Sin elegir");
  if (previewDelivery) previewDelivery.textContent = getDeliveryLabel();
  if (previewStock) previewStock.textContent = String(parseStock(stockInput?.value) || 0);
  if (previewPublication) previewPublication.textContent = getPublicationLabel();
  if (previewImage && !hasImage) previewImage.src = existingImageUrl || "/logo2.svg";
};

/* Conserva el resumen cargado antes de limpiar el formulario. */
const showSuccessState = (product) => {
  if (successPreviewImage) {
    successPreviewImage.src = product.imageUrl || "/logo2.svg";
    successPreviewImage.alt = product.title || "Imagen del producto publicado";
  }
  if (successPreviewTitle) successPreviewTitle.textContent = product.title || "Nombre del producto";
  if (successPreviewPrice) successPreviewPrice.textContent = product.price || "$0 ARS";
  if (successPreviewDescription) successPreviewDescription.textContent = product.description || "Sin descripción.";
  if (successPreviewCategory) successPreviewCategory.textContent = product.category || "Sin categoría";
  if (successPreviewLocation) successPreviewLocation.textContent = product.location || "Sin elegir";
  if (successPreviewDelivery) successPreviewDelivery.textContent = product.delivery || "Sin elegir";
  if (successPreviewStock) successPreviewStock.textContent = String(product.stock || 0);
  if (successPreviewPublication) successPreviewPublication.textContent = product.publication || getPublicationLabel();
  if (form) form.classList.add("ab-is-hidden");
  if (successPanel) successPanel.classList.remove("ab-is-hidden");
  progressSteps.forEach((_, index) => {
    setStepState(index, true);
    setActiveStepState(index, false);
  });
  if (progressCount) progressCount.setAttribute("aria-label", "Producto publicado");
};

/* Aplica optimización a todas las imágenes. */
const optimizeImages = async (files) => {
  const optimized = [];
  for (const file of files) {
    const next = await resizeProductImage(file);
    optimized.push(next);
  }
  return optimized;
};

/* Sube imágenes a storage y devuelve URLs públicas. */
const uploadImages = async (userId, productId, files) => {
  if (files.length === 0) return [];
  const uploads = files.map(async (file, index) => {
    const extension = getProductImageExtension(file);
    if (!extension) return null;
    const path = `${userId}/${productId}/image-${index + 1}-${Date.now()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from(IMAGE_BUCKET)
      .upload(path, file, { upsert: false, contentType: file.type });
    if (uploadError) {
      return null;
    }
    const { data } = supabase.storage.from(IMAGE_BUCKET).getPublicUrl(path);
    return data?.publicUrl ?? null;
  });
  const results = await Promise.all(uploads);
  return results.filter(Boolean);
};

/* Crea el producto, sube imágenes y actualiza el registro. */
const submitProduct = async () => {
  if (!form || !titleInput || !categorySelect || !priceInput) return;
  const title = String(titleInput.value ?? "").trim();
  const categoryId = String(categorySelect.value ?? "").trim();
  const description = String(descriptionInput?.value ?? "").trim();
  const price = parsePrice(priceInput.value);
  const stock = parseStock(stockInput?.value);
  const publicationType = String(publicationTypeInput?.value ?? "permanent").trim();
  const location = String(locationInput?.value ?? "").trim();
  const locations = getSelectedLocations();
  const publicPhone = String(publicPhoneInput?.value ?? "").trim();
  const publicEmail = String(publicEmailInput?.value ?? "").trim();
  const deliveryMethods = collectDeliveryMethods();
  const shippingRates = collectShippingRates();
  const pickupAddress = String(pickupAddressInput?.value ?? "").trim();
  const images = collectImages();
  const imageError = validateImages(images);

  if (!title) {
    setFeedback("El nombre del producto es obligatorio.");
    return;
  }
  if (!categoryId) {
    setFeedback("Seleccioná una categoría.");
    return;
  }
  if (!description) {
    setFeedback("La descripción es obligatoria.");
    return;
  }
  if (!price) {
    setFeedback("Ingresá un precio válido.");
    return;
  }
  if (!stock) {
    setFeedback("El stock debe estar entre 1 y 100.");
    return;
  }
  if (!location) {
    setFeedback("Seleccioná una ubicación.");
    return;
  }
  if (hasShippingSelected() && !hasValidShippingRates()) {
    setFeedback("Indicá un costo de envío entre $0 y $5.000 para cada ciudad seleccionada.");
    return;
  }
  if (!publicPhone) {
    setFeedback("Ingresá un teléfono público.");
    return;
  }
  if (!publicEmail) {
    setFeedback("Ingresá un email público.");
    return;
  }
  if (!hasShippingSelected() && !pickupAddress) {
    setFeedback("Ingresá la dirección.");
    return;
  }
  if (images.length === 0 && !editingProductId) {
    setFeedback("Subí una imagen del producto.");
    return;
  }
  if (imageError) {
    setFeedback(imageError);
    return;
  }

  /* Requiere sesión válida. */
  const session = await ensureSession();
  if (!session) return;

  if (submitButton) submitButton.disabled = true;
  setFeedback("Publicando...");

  try {
    /* Optimiza imágenes antes de subir. */
    const optimizedImages = await optimizeImages(images);
    const productPayload = {
      category_id: categoryId,
      title,
      description,
      price,
      stock,
      publication_type: publicationType,
      location,
      locations,
      delivery_methods: deliveryMethods,
      shipping_rates: shippingRates,
      pickup_address: deliveryMethods.includes("retiro") ? pickupAddress || null : null,
    };
    const response = editingProductId
      ? await requestProductApi(`/api/products/${encodeURIComponent(editingProductId)}`, { method: "PATCH", body: JSON.stringify(productPayload) })
      : await requestProductApi("/api/products", { method: "POST", body: JSON.stringify(productPayload) });
    const productId = String(response?.product?.id ?? editingProductId).trim();
    const imageUrls = productId
      ? await uploadImages(session.user.id, productId, optimizedImages)
      : [];
    if (images.length > 0 && imageUrls.length === 0) {
      throw new Error("No se pudo subir la imagen. La publicación quedó oculta para que puedas reintentar sin perder seguridad.");
    }
    if (productId && imageUrls.length > 0) {
      await requestProductApi(`/api/products/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          image_url: imageUrls[0],
          image_urls: imageUrls,
        }),
      });
    }

    if (!editingProductId && response?.requires_payment) {
      setFeedback("Abriendo el pago de la publicación mensual...");
      const checkout = await requestProductApi("/api/publication-checkout", {
        method: "POST",
        body: JSON.stringify({ product_id: productId }),
      });
      if (!checkout?.init_point) throw new Error("No se pudo iniciar el pago mensual.");
      window.location.href = checkout.init_point;
      return;
    }

    const publishedProduct = {
      title: normalizeProductTitle(title),
      description,
      price: formatPrice(price),
      category: getCategoryName(),
      location: formatProductLocation(location, "Sin elegir"),
      delivery: hasShippingSelected() ? "Envío" : "Retiro en domicilio",
      stock,
      publication: getPublicationLabel(),
      imageUrl: imageUrls[0] || existingImageUrl || previewImage?.src || "/logo2.svg",
    };

    /* Reinicio de interfaz luego de publicar. */
    form.reset();
    clearPreviews();
    resetDeliverySelection();
    resetLocationSelection();
    updatePickupAddressVisibility();
    updatePublisherUi();
    setFeedback("");
    if (successTitle) successTitle.textContent = editingProductId ? "Cambios guardados." : "Felicitaciones, tu producto se ha publicado.";
    if (successCopy) successCopy.textContent = editingProductId ? "La publicación quedó actualizada." : "La publicación ya está disponible para compradores.";
    showSuccessState(publishedProduct);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    setFeedback(error instanceof Error ? error.message : "No se pudo publicar el producto.");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
};

/* Inicialización y eventos de navegación Astro. */
initProductForm();

document.addEventListener("astro:page-load", initProductForm);
document.addEventListener("astro:after-swap", initProductForm);
window.addEventListener("pageshow", initProductForm);
