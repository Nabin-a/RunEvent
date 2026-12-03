export type EventStatus =
  | 'draft'
  | 'in_review'
  | 'published'
  | 'closed'
  | 'completed'
  | 'suspended'
  | 'cancelled';

export type RegistrationStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'cancelled'
  | 'expired';

export type CustomFieldType =
  | 'text'
  | 'textarea'
  | 'email'
  | 'phone'
  | 'number'
  | 'date'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'multiselect'
  | 'file'
  | 'image_choice'
  | 'address'
  | 'size_selector'
  | 'distance_selector'
  /** form content, not a question (24 Nov 2026): a sub-heading / a paragraph of explanation */
  | 'heading'
  | 'note';

export type FormFieldPolicy = 'LOCKED' | 'CONFIGURABLE' | 'CUSTOMIZABLE';

export interface ConditionalRule {
  id: string;
  sourceFieldKey: string;
  operator: 'equals' | 'not_equals' | 'contains';
  value: string;
  targetType: 'field' | 'step';
  targetKey: string;
}

export interface RegistrationStepDef {
  id: string;
  key: string;
  titleTh: string;
  descriptionTh: string;
  order: number;
  enabled: boolean;
  isSystemLocked: boolean;
  visibilityCondition?: ConditionalRule;
}

export type PaymentStatus = 'pending' | 'succeeded' | 'failed' | 'expired';

export type RefundStatus =
  | 'none'
  | 'requested'
  | 'approved'
  | 'processing'
  | 'succeeded'
  | 'rejected';

export type PayoutStatus = 'scheduled' | 'processing' | 'paid' | 'held';

export type FulfillmentStatus =
  | 'not_ready'
  | 'ready'
  | 'checked_in'
  | 'kit_picked_up';

export type FeeBearerPolicy =
  | 'runner_pays'
  | 'organizer_absorbs'
  | 'split_50_50';

export type OrgRole = 'owner' | 'event_manager' | 'finance' | 'staff';

export type TimeWindowFilter = 'all_time' | 'last_30d' | 'last_7d';

export type SimulatedUiState =
  | 'normal'
  | 'loading'
  | 'partial_error'
  | 'permission_denied';

export type AuthProviderType = 'password' | 'google' | 'line' | 'facebook';

export interface LinkedAuthIdentity {
  id: string;
  provider: AuthProviderType;
  providerSubject: string;
  providerEmail?: string;
  linkedAt: string;
}

export interface DeviceSession {
  id: string;
  deviceLabel: string;
  locationHint: string;
  lastActiveAt: string;
  isCurrentDevice: boolean;
}

export interface OrganizationMembership {
  organizationId: string;
  role: OrgRole;
  assignedEventIds?: string[];
}

export type ShirtSizeCode = string;
export type ShirtCutType = 'Unisex' | 'Men' | 'Women';
export type ShirtFitType = 'Regular Fit' | 'Slim Fit' | 'Oversize';

export interface ShirtSizeMeasurement {
  chestInch: string;
  lengthInch: string;
}

export interface PlatformShirtSizeOption {
  code: ShirtSizeCode;
  label: string;
  enabled: boolean;
  sortOrder: number;
  chartByType: Record<ShirtCutType, ShirtSizeMeasurement>;
}

export type ProfileCompletionSectionKey =
  | 'personal'
  | 'contact'
  | 'running_prefs'
  | 'emergency'
  | 'address';

export interface PlatformProfileConfig {
  shirtSizes: PlatformShirtSizeOption[];
  requiredProfileSections: ProfileCompletionSectionKey[];
  distanceOptions: string[];
  runningTypeOptions: string[];
}

export interface RunnerEmergencyContact {
  id: string;
  contactName: string;
  relationship: string;
  phone: string;
  email?: string;
  isPrimary: boolean;
}

export interface RunnerSavedAddress {
  id: string;
  addressName: string;
  recipientName: string;
  phone: string;
  address: string;
  province: string;
  district: string;
  subdistrict: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export interface RunnerSocialLinks {
  facebook?: string;
  instagram?: string;
  line?: string;
  strava?: string;
  website?: string;
  otherLinks?: { id: string; label: string; url: string }[];
}

export interface RunnerNotificationPrefs {
  emailNotification: boolean;
  smsNotification: boolean;
  eventUpdates: boolean;
  registrationConfirmation: boolean;
  paymentConfirmation: boolean;
  raceReminder: boolean;
  raceResultAnnouncement: boolean;
  marketingPromotion: boolean;
}

export interface RaceResultSnapshot {
  gunTime: string;
  chipTime: string;
  paceMinPerKm: string;
  overallRank: string;
  categoryRank: string;
  status: 'Finisher' | 'DNF' | 'DNS';
  certificateCode: string;
  verifiedAt: string;
}

export interface RunnerAchievement {
  id: string;
  title: string;
  eventId: string;
  eventNameTh: string;
  achievementType:
    | 'Finisher'
    | 'Personal Best'
    | 'Age Group Podium'
    | 'Official Record';
  achievementDate: string;
  medalOrAward: string;
  certificateCode: string;
  distanceKm: number;
  finishTime?: string;
}

export interface LoginHistoryEntry {
  id: string;
  timestamp: string;
  method: string;
  deviceLabel: string;
  ipOrLocation: string;
  status: 'success' | 'revoked' | 'failed';
}

/** One consent decision (PDPA). Terms acceptance and marketing opt-in are recorded separately. */
export interface ConsentRecord {
  id: string;
  type: 'terms' | 'privacy' | 'marketing';
  granted: boolean;
  /** Document version the user saw; only set for terms/privacy. */
  version?: string;
  recordedAt: string;
  source: 'signup' | 'account_settings' | 'login_prompt';
}

export interface SavedParticipant {
  id: string;
  firstName: string;
  lastName: string;
  nickname?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  nicknameEn?: string;
  dateOfBirth?: string;
  gender?: 'ชาย' | 'หญิง' | 'ไม่ระบุ';
  nationality?: string;
  idType?: 'none' | 'thai_id' | 'passport';
  idNumber?: string;
  phone?: string;
  /** the friend's own email; must differ from the account owner's (26 Nov 2026) */
  email?: string;
  preferredShirtSize?: ShirtSizeCode;
  emergencyContactName?: string;
  emergencyContactRelation?: string;
  emergencyContactPhone?: string;
  relationshipToOwner?: string;
  /** cropped profile picture (data URL, 320px JPEG) */
  avatarDataUrl?: string;
  lastUsedAt?: string;
}

export interface RunnerProfileData {
  // 1. Personal Information
  avatarDataUrl?: string;
  firstName?: string;
  lastName?: string;
  nickname?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  nicknameEn?: string;
  dateOfBirth?: string;
  gender?: 'ชาย' | 'หญิง' | 'ไม่ระบุ';
  phone?: string;
  phoneVerified?: boolean;
  nationality?: string;
  idType?: 'none' | 'thai_id' | 'passport';
  idNumber?: string;
  country?: string;
  province?: string;
  district?: string;
  subdistrict?: string;
  postalCode?: string;
  address?: string;

  // 2. Running & Shirt Preferences
  preferredShirtSize?: ShirtSizeCode;
  preferredShirtType?: ShirtCutType;
  preferredShirtFit?: ShirtFitType;
  preferredDistances?: string[];
  preferredRunningTypes?: string[];
  runningGoal?: string;
  favoriteEventIds?: string[];
  runningExperience?: 'Beginner' | 'Intermediate' | 'Advanced';

  // 3. Emergency Contacts (Legacy single fields kept for backward compatibility + multi-list)
  emergencyContactName?: string;
  emergencyContactRelation?: string;
  emergencyContactPhone?: string;
  emergencyContacts?: RunnerEmergencyContact[];

  // 4. Address Book
  savedAddresses?: RunnerSavedAddress[];

  // 4.1 Saved Participants (สมัครให้ผู้อื่น)
  savedParticipants?: SavedParticipant[];

  // 7. Social Links
  socialLinks?: RunnerSocialLinks;

  // 9. Notification Preferences
  notificationPrefs?: RunnerNotificationPrefs;
}

export type OrganizationType =
  | 'Private Company'
  | 'Government Organization'
  | 'Sports Club / Association'
  | 'Independent Organizer'
  | 'Non-Profit Organization'
  | 'Other';

export type OrganizerVerificationWorkflowStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'MORE_INFORMATION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export interface OrganizerDocumentItem {
  id: string;
  category: 'identity' | 'organization' | 'authorization';
  docTypeLabel: string;
  fileName: string;
  fileSizeKb: number;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  expiryDate?: string;
  privateStorageKey: string;
}

export interface VerificationHistoryEntry {
  id: string;
  status: OrganizerVerificationWorkflowStatus;
  actorName: string;
  note: string;
  timestamp: string;
}

export interface UserAccount {
  id: string;
  code: string;
  fullNameTh: string;
  fullNameEn: string;
  contactEmail: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
  demoPasswordHint?: string;
  identities: LinkedAuthIdentity[];
  sessions: DeviceSession[];
  memberships: OrganizationMembership[];
  runnerProfile?: RunnerProfileData;
  accountStatus?: 'active' | 'deactivated' | 'deletion_requested';
  deletionRequestReason?: string;
  deletionRequestedAt?: string;
  /** ISO time the account row was first created (missing for accounts created before this was tracked). */
  createdAt?: string;
  passwordChangedAt?: string;
  lastLoginAt?: string;
  consents?: ConsentRecord[];
  loginHistory?: LoginHistoryEntry[];
  achievements?: RunnerAchievement[];
  isPlatformAdmin?: boolean;
  demoRoleSummary: string;
  isDemoPreset: boolean;
}

export interface TeamInvitation {
  id: string;
  inviteCode: string;
  organizationId: string;
  targetEmail?: string;
  role: OrgRole;
  assignedEventIds?: string[];
  expiresAt: string;
  usedByUserId?: string;
}

export interface ReturnIntent {
  surface:
  | 'events'
  | 'my_orders'
  | 'organizer'
  | 'platform_admin'
  | 'account_security'
  | 'runner_profile';
  eventId?: string | null;
  eventTab?: 'register' | 'storefront' | 'info_results';
  label: string;
}

export interface Organization {
  id: string;
  code: string;
  nameTh: string;
  nameEn: string;
  province: string;
  verificationStatus: 'verified' | 'pending_review' | 'suspended';
  workflowStatus?: OrganizerVerificationWorkflowStatus;
  /** the organization's own shirt size tables, reused by its events (1 Dec 2026); members only */
  sizeSets?: OrgSizeSet[];
  referenceNumber?: string;
  orgType?: OrganizationType;
  businessRegNumber?: string;
  website?: string;
  orgPhone?: string;
  officeAddress?: {
    address: string;
    province: string;
    district: string;
    subdistrict: string;
    postalCode: string;
    country: string;
  };
  descriptionTh?: string;
  previousEvents?: string;
  facebookPage?: string;
  mainContact?: {
    name: string;
    position: string;
    phone: string;
    email: string;
  };
  documents?: OrganizerDocumentItem[];
  verificationHistory?: VerificationHistoryEntry[];
  submittedAt?: string;
  payoutBankSummary: string;
  payoutReady: boolean;
  contactEmail: string;
}

export interface PriceTier {
  id: string;
  label: string;
  priceSatang: number;
  startsAt: string;
  endsAt: string;
  isCurrent: boolean;
}

export interface RaceCategory {
  id: string;
  code: string;
  name: string;
  distanceKm: number;
  startTimeLocal: string;
  cutoffHours: number;
  categoryQuota: number;
  bibPrefix: string;
  colorTag: 'vermilion' | 'navy' | 'forest' | 'amber';
  priceTiers: PriceTier[];
  /** Which date the runner's age is counted on. Missing = 'race_day'. */
  ageBasis?: AgeBasis;
  /** Eligibility: youngest / oldest allowed age (whole years) on the basis date. */
  minAge?: number | null;
  maxAge?: number | null;
  /** Organizer-defined age groups (divisions) used for grouping and results. */
  ageGroups?: AgeGroupDef[];
}

/**
 * race_day  = age on the event date (default)
 * year_end  = age on 31 December of the event year (age = event year − birth year)
 */
export type AgeBasis = 'race_day' | 'year_end';

export type AgeGroupGender = 'all' | 'ชาย' | 'หญิง';

export interface AgeGroupDef {
  id: string;
  gender: AgeGroupGender;
  minAge: number;
  /** null = no upper bound ("60 ปีขึ้นไป") */
  maxAge: number | null;
}

/** Age and division frozen on the registration when it was created. */
export interface RegistrationAgeSnapshot {
  ageYears: number;
  basis: AgeBasis;
  basisDate: string;
  dateOfBirth: string;
  groupId: string | null;
  groupLabelTh: string | null;
  computedAt: string;
}

export interface ShirtStock {
  size: ShirtSizeCode;
  total: number;
  reservedOrConfirmed: number;
}

/* shirt size sets (1 Dec 2026, docs/size-sets-plan.md) */
export type SizeSetType = 'men' | 'women' | 'kids' | 'unisex' | 'custom';
export type SizeSetUnit = 'inch' | 'cm';
export interface SizeSetSize {
  code: string;
  chest: number | null;
  length: number | null;
}
/** a size table in the organization's library, reused by its own events only */
export interface OrgSizeSet {
  id: string;
  name: string;
  type: SizeSetType;
  /** the organizer's own name for the type when `type` is 'custom' */
  customType?: string;
  unit: SizeSetUnit;
  sizes: SizeSetSize[];
  updatedAt: string;
  /** offered by every event of the organization that has no sets of its own (1 Dec 2026, user
   *  picked option A of output/size-tabs-mockup) */
  isDefault?: boolean;
}
/** a copy of a library set inside an event, with the shirts of each size */
export interface EventShirtSet {
  id: string;
  /** the library set it was copied from, and when */
  fromSetId?: string;
  copiedAt?: string;
  name: string;
  type: SizeSetType;
  customType?: string;
  unit: SizeSetUnit;
  /** distances that offer this set; empty or missing = every distance */
  categoryIds?: string[];
  /** reservedOrConfirmed is counted by the server from the entries, never taken from a page */
  sizes: (SizeSetSize & { total: number; reservedOrConfirmed: number })[];
}

export interface ReadinessCheck {
  id: string;
  label: string;
  passed: boolean;
  fixTargetHint: string;
}

export interface CustomRegistrationField {
  id: string;
  fieldKey?: string;
  label: string;
  descriptionTh?: string;
  placeholderTh?: string;
  type: CustomFieldType;
  stepKey?: string;
  required: boolean;
  options?: string[];     // ใช้เมื่อ type เป็น 'select' / 'radio' / 'multiselect'
  isSensitive: boolean;   // ถ้าเป็น true จะซ่อนจากเจ้าหน้าที่รับอุปกรณ์หน้างาน
  policy?: FormFieldPolicy;
  defaultValue?: string;
  minLength?: number;
  maxLength?: number;
  minValue?: number;
  maxValue?: number;
  allowedFileTypes?: string;
  maxFileSizeMb?: number;
  regexPattern?: string;
  validationMessageTh?: string;
  visibilityCondition?: ConditionalRule;
  /** radio / multiselect: an "Other (please specify)" choice with a text box */
  allowOther?: boolean;
  /** multiselect: how many choices at least / at most */
  minChoices?: number;
  maxChoices?: number;
  /** shown only to runners of these distances (category codes); empty = everyone */
  categoryCodes?: string[];
  /** retired: kept for answers already given, no longer asked */
  hidden?: boolean;
  /** organizer's question that asks for sensitive data: waits for the Platform Owner, not asked until approved */
  approval?: 'pending' | 'approved';
  /** a "profile block" (30 Nov 2026): filled in from the runner's profile when they register themself */
  profileKey?: ProfileBlockKey;
}

/**
 * The standard set's fields the organizer may switch (30 Nov 2026): hidden, asked, or required.
 * Unset = asked, not required (as before). See STANDARD_FIELDS in registrationForm.ts.
 */
export type StandardFieldKey = 'nameTh' | 'nickname' | 'dob' | 'gender' | 'phone' | 'idDoc';
export type StandardFieldMode = 'off' | 'optional' | 'required';
/** a place in the person card the organizer may move (30 Nov 2026): the switchable fields plus the
 *  always-asked English name and emergency contact. The distance stays first, the shirt has its own step. */
export type StandardOrderKey = StandardFieldKey | 'nameEn' | 'emergency';
export type StandardFields = Partial<Record<StandardFieldKey, StandardFieldMode>> & {
  /** the card's order; unset = the default order (STANDARD_ORDER) */
  order?: StandardOrderKey[];
};

/** runner-profile data an organizer may ask for as a block that fills itself in (registrationForm.ts) */
export type ProfileBlockKey = 'nationality' | 'province' | 'homeAddress' | 'runningExperience' | 'runningGoal';

/** a registration step the organizer adds (24 Nov 2026); placed after "runner details", before the shop */
export interface OrganizerFormStep {
  id: string;
  title: string;
  description?: string;
  /** shown only to runners of these distances (category codes); empty = everyone */
  categoryCodes?: string[];
  /** retired: kept because it holds answered questions */
  hidden?: boolean;
}

/**
 * System parts of the registration form (27 Nov 2026): what the server needs to price the entry,
 * hold the seat and shirt, make the BIB and insure the runner. Each sits in exactly one step; it
 * can move to another step but never be removed.
 */
export type FormCoreBlock = 'category' | 'participant' | 'souvenir' | 'delivery' | 'review';
/** a system part that no longer exists: the shirt moved into the runner details on 28 Nov 2026 */
export type RetiredFormBlock = 'shirt';

/**
 * One registration step (27 Nov 2026, docs/registration-form-editor-plan.md section 9): the organizer
 * may add, remove, rename and reorder steps; payment is not one of them and always comes last.
 * Questions point at their step with `CustomRegistrationField.stepKey`.
 */
export interface FormStepDef {
  id: string;
  title: string;
  description?: string;
  /** system parts in this step, in order */
  blocks?: FormCoreBlock[];
  /** shown only to runners of these distances (category codes); empty = everyone */
  categoryCodes?: string[];
  /** retired: kept because it holds answered questions */
  hidden?: boolean;
  lock?: EditorLock;
}

export interface GlobalFormFieldDef extends CustomRegistrationField {
  fieldKey: string;
  policy: FormFieldPolicy;
  categoryTag: 'system' | 'running_standard' | 'custom_library';
}

export interface FormTemplate {
  id: string;
  code: string;
  nameTh: string;
  descriptionTh: string;
  status: 'draft' | 'published';
  versionLabel: string;
  updatedAt: string;
  steps: RegistrationStepDef[];
  fieldIds: string[];
  conditionalRules: ConditionalRule[];
}

export interface EventFormVersionRecord {
  versionId: string;
  versionLabel: string;
  templateId: string;
  status: 'draft' | 'published';
  publishedAt: string;
  changeSummary: string;
  steps: RegistrationStepDef[];
  fields: CustomRegistrationField[];
  /** the organizer's own steps at that version */
  customSteps?: OrganizerFormStep[];
  /** every step in order at that version (27 Nov 2026) */
  flow?: FormStepDef[];
  /** the most people per order at that version (28 Nov 2026) */
  maxEntries?: number;
  /** the standard set's switches at that version (30 Nov 2026) */
  standard?: StandardFields;
  publishedBy?: string;
}

export interface OrganizerFieldRequest {
  id: string;
  requestCode: string;
  organizationId: string;
  eventId: string;
  requestedByName: string;
  requestedLabelTh: string;
  requestedFieldKey: string;
  inputType: CustomFieldType;
  targetStepKey: string;
  required: boolean;
  isSensitive: boolean;
  options?: string[];
  conditionHint?: string;
  reasonNote: string;
  /** 'cancelled': the organizer took the request back while it waited (3 Dec 2026) */
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  adminNote?: string;
  createdAt: string;
  resolvedAt?: string;
  /** the kind of question wanted (3 Dec 2026, "อยากได้คำถามประเภทอะไร") */
  kind?: QuestionKind;
  /** the help line under the question */
  descriptionTh?: string;
  /** a change asked for a question already in the library (its id), not a new question */
  changeOfId?: string;
  requestedById?: string;
  cancelledAt?: string;
  cancelledByName?: string;
  /** what the Platform Owner made of it: the question's id and where it went */
  resultQuestionId?: string;
  resultScope?: 'event';
}

/**
 * Registration questions are owned by the Platform Owner (3 Dec 2026, docs/registration-form-editor-plan.md
 * section 11): only the platform writes a question's text, kind and choices. The organizer picks
 * questions from the library into the form and sets only where they sit, "บังคับตอบ" and which
 * distances are asked; anything else is a request to the platform.
 */
export type QuestionKind = 'text' | 'radio' | 'checkbox' | 'select';
/** standard: the set every form starts from (no shared set since 3 Dec 2026);
 *  event: made by the platform for one event (organizer questions from before 3 Dec 2026 moved here) */
export type QuestionScope = 'standard' | 'event';
export interface LibraryQuestion
  extends Pick<
    CustomRegistrationField,
    | 'id'
    | 'label'
    | 'type'
    | 'options'
    | 'descriptionTh'
    | 'placeholderTh'
    | 'isSensitive'
    | 'allowOther'
    | 'minLength'
    | 'maxLength'
    | 'minValue'
    | 'maxValue'
    | 'minChoices'
    | 'maxChoices'
    | 'profileKey'
  > {
  scope: QuestionScope;
  eventId?: string;
  organizationId?: string;
  /** a standard question that lives in the runner card (the standard set's switches) */
  standardKey?: StandardFieldKey;
  createdAt?: string;
  createdBy?: string;
  /** the organizer request it was made from */
  fromRequestId?: string;
}

export interface CategoryQuotaPatch {
  maxQuota: number;
  registeredCount: number; // ชำระเงินสำเร็จแล้ว
  reservedCount: number;   // กำลังถือโควตารอผลชำระเงิน
}

export interface EventCustomConfigPatch {
  customFields?: CustomRegistrationField[];
}

export interface RegistrationAnswerPatch {
  customAnswers?: Record<string, string | boolean>;
}

export type SellerServiceModel =
  | 'organizer_self_sell'
  | 'kratai_produce_bulk'
  | 'kratai_full_service';

export interface EventProduct {
  id: string;
  sku: string;
  eventId: string;
  nameTh: string;
  categoryLabel: 'เสื้อที่ระลึก' | 'เหรียญที่ระลึก' | 'อุปกรณ์เสริม';
  saleMode: 'ready_stock' | 'preorder';
  serviceModel: SellerServiceModel;
  sellerLabel: string;
  fulfillmentOwnerLabel: string;
  priceSatang: number;
  shippingFeeSatang: number;
  stockOrCeiling: number;
  soldCount: number;
  preorderMinQty?: number;
  preorderCloseDate?: string;
  estimatedDeliveryNote: string;
  refundAndMinPolicyNote: string;
  availableSizes: string[];
  description: string;
  /** the product's picture (3 Dec 2026): shown in the shop and on the event page; a new page
   *  version is not published while a product lacks one */
  imageUrl?: string;
}

export interface MerchOrderRecord {
  id: string;
  merchOrderCode: string;
  /** orders placed together from one storefront cart share this code */
  checkoutCode?: string;
  eventId: string;
  organizationId: string;
  buyerUserId?: string;
  buyerName: string;
  buyerEmail: string;
  productId: string;
  productNameTh: string;
  sellerLabel: string;
  variantSize: string;
  quantity: number;
  deliveredQty: number;
  deliveryMethod: 'pickup_at_expo' | 'postal_shipping';
  shippingAddress?: string;
  trackingCode?: string;
  unitPriceSatang: number;
  shippingSatang: number;
  totalPaidSatang: number;
  paymentStatus: PaymentStatus;
  fulfillmentStatus:
  | 'unallocated'
  | 'preparing'
  | 'ready_or_shipped'
  | 'partial_received'
  | 'completed';
  pickupToken: string;
  linkedRegistrationCode?: string;
  createdAt: string;
}

export interface ProductionInquiry {
  id: string;
  inquiryCode: string;
  organizationId?: string;
  requesterName: string;
  requesterContact: string;
  eventId?: string;
  contextType: 'event_organizer' | 'club_or_company';
  itemType:
  | 'เสื้อแข่งขันและเสื้อที่ระลึก'
  | 'เหรียญรางวัลและสายคล้อง'
  | 'ชุดเสื้อพร้อมเหรียญครบวงจร';
  serviceModel: 'produce_bulk' | 'full_preorder_fulfillment';
  packageEntitlementQty: number;
  addonStoreQty: number;
  organizerBufferQty: number;
  existingStockDeductedQty: number;
  netQtyToProduce: number;
  artworkVersion: string;
  targetDeliveryDate: string;
  quoteStatus: 'draft' | 'submitted' | 'quoted_demo' | 'accepted';
  productionStatus:
  | 'awaiting_approval'
  | 'ready_to_produce'
  | 'in_production'
  | 'qc_passed';
  quotedTotalSatang?: number;
  adminNote?: string;
  createdAt: string;
}

/** Built-in sections of the public event page (their data comes from the event settings). */
export type EventDetailBlockId = 'about' | 'categories' | 'racepack' | 'schedule' | 'venue' | 'merch';

/** A layout slot: a built-in section, or `custom:<id>` for a free block the organizer added. */
export type EventDetailLayoutKey = EventDetailBlockId | `custom:${string}`;

export interface EventDetailLayoutItem {
  block: EventDetailLayoutKey;
  visible: boolean;
  /** the organizer's own guard in the editor, like Canva (27 Nov 2026): 'position' = can't move or
   *  delete, text still editable; 'all' = can't move, edit or delete until unlocked. No effect on the page. */
  lock?: EditorLock;
}

/** a lock the organizer sets on a page block or a form step so it is not changed by mistake (27 Nov 2026) */
export type EditorLock = 'position' | 'all';

/** Kinds of pieces an organizer can drop into a free block (set chosen 23 Nov 2026). */
export type EventPageItemKind =
  | 'heading'
  | 'text'
  | 'list'
  | 'table'
  | 'faq'
  | 'image'
  | 'gallery'
  | 'file'
  | 'link'
  | 'divider'
  /** another block (built-in or free) placed inside a column; one level deep only (decision 23 Nov 2026) */
  | 'nested'
  /** read-only event data (prices, seats, sizes, venue…) shown live; see data/eventDataPieces.ts */
  | 'data'
  /** cards with a title, a description and a short tag (e.g. what runners get) */
  | 'cards'
  /** a time line: time, title, detail (e.g. the event schedule) */
  | 'timeline';

/** where a data piece reads from (phase A, 24 Nov 2026) */
export type EventDataSource = 'categories' | 'quota' | 'register' | 'sizechart' | 'venue' | 'contact' | 'kit' | 'products';

/** display choices of a data piece; the values themselves are never edited here */
export interface EventDataPieceOptions {
  /** categories / quota: only these categories (empty = all) */
  categoryIds?: string[];
  showAllTiers?: boolean;
  showAge?: boolean;
  layout?: 'cards' | 'table';
  quotaMode?: 'per-category' | 'total';
  quotaStyle?: 'number' | 'label';
  showStock?: boolean;
  showDate?: boolean;
  showRules?: boolean;
  /** products: how many to show (1-8) */
  productCount?: number;
  productCategory?: string;
}

/** one thing runners get (race pack card); `icon` = a CARD_ICONS name, `iconImage` = an uploaded icon */
export interface RacePackItem {
  title: string;
  detail: string;
  scope: string;
  icon?: string;
  iconImage?: string;
}

/** a picture on the event page: an uploaded WebP/JPEG/PNG data URL with its text for screen readers */
export interface PageImage {
  url: string;
  alt: string;
}

/** organizer text of the built-in blocks about / race pack / schedule */
export interface EventCoreText {
  about?: { paragraphs: string[]; highlights: string[] };
  /** showStock true: the size table shows "ว่าง N ตัว" (2 Dec 2026). Unset = hidden (user decision
   *  3 Dec 2026: off by default). Only this decides; the event-wide switch (RaceEvent.showProductStock)
   *  covers souvenirs */
  racepack?: { items: RacePackItem[]; showStock?: boolean };
  schedule?: { items: { timeLabel: string; title: string; detail: string }[] };
  /** pictures of the standard blocks (3 Dec 2026, user decision): up to 6 a block; one = a wide
   *  picture, more = a gallery; every picture needs its text before the page is published */
  blockImages?: Partial<Record<EventDetailBlockId, PageImage[]>>;
}

/** One piece inside a column of a free block. Only the fields of its kind are used. */
export interface EventPageItem {
  id: string;
  kind: EventPageItemKind;
  /** heading / text */
  text?: string;
  /** heading: its level on the page (3 Dec 2026, user decision). H1 is the event's name, so 2-4;
   *  unset = 3 (headings saved before levels existed) */
  level?: 2 | 3 | 4;
  /** list */
  items?: string[];
  ordered?: boolean;
  /** table: rows of cells, the first row is the header */
  rows?: string[][];
  /** faq */
  faqs?: { q: string; a: string }[];
  /** image */
  imageUrl?: string;
  imageAlt?: string;
  /** gallery */
  images?: { url: string; alt: string }[];
  /** file (PDF) */
  fileUrl?: string;
  fileName?: string;
  /** link / file: button text */
  label?: string;
  /** link: address (http/https only) */
  href?: string;
  /** nested: the block shown here, a built-in id or `custom:<id>`; it is then not in the page layout */
  ref?: EventDetailLayoutKey;
  /** data: which event data it shows, and how */
  source?: EventDataSource;
  options?: EventDataPieceOptions;
  /** cards */
  /** cards; `icon` = a name from CARD_ICONS (empty = gift), `iconImage` = an uploaded icon (wins over `icon`) */
  cards?: { title: string; detail: string; scope: string; icon?: string; iconImage?: string }[];
  /** timeline */
  timeline?: { timeLabel: string; title: string; detail: string }[];
}

/** A free block: organizer-named section with 1-3 columns (one column on phones). */
export interface EventCustomBlock {
  id: string;
  /** '' = no heading of its own (3 Dec 2026): the page is one flow and headings are pieces, so a
   *  block added under a heading does not bring a heading of its own */
  title: string;
  columns: 1 | 2 | 3;
  /** one list of pieces per column; cells.length === columns */
  cells: EventPageItem[][];
}

/** what the organizer may change on the sticky register card (24 Nov 2026); prices, seats,
 *  categories, status and the register button always come from the system */
export interface EventRegisterCardConfig {
  /** small heading above the event name (default "สมัครร่วมงาน") */
  kicker?: string;
  /** one short promo line under the event name */
  promo?: string;
  showMascot?: boolean;
  /** the whole-event seat bar (only ever shown while the total cap is on) */
  showQuota?: boolean;
  showShortcuts?: boolean;
  /** the race-day countdown under the event title (28 Nov 2026); kept with the card's switches so it
   *  is drafted and published with the page. undefined = shown (only in the last 30 days) */
  showCountdown?: boolean;
}

export interface EventDetailPage {
  layout: EventDetailLayoutItem[];
  customBlocks: EventCustomBlock[];
  /** the sticky register card's text and switches */
  card?: EventRegisterCardConfig;
  /** 2 = built-in blocks already turned into free blocks (24 Nov 2026); older pages are converted on read.
   *  3 = freely arranged page (27 Nov 2026): built-in blocks may be hidden or removed like any other */
  v?: 2 | 3;
  /** edited text of the built-in blocks; copied onto the event when published */
  coreText?: EventCoreText;
  /** a new cover picked in the page editor (2 Dec 2026, approved output/cover-in-preview-mockup);
   *  copied onto the event's coverImageUrl / coverImageAlt when published. Absent = no change;
   *  url '' = back to the drawn cover */
  cover?: EventPageCover;
}

export interface EventPageCover {
  url: string;
  alt?: string;
}

/** who took something down and when (27 Nov 2026) */
export interface PublishHold {
  at: string;
  by: string;
}

/** something set to go live later: `at` is UTC (shown in the event's time zone) */
export interface PublishSchedule<T> {
  id: string;
  at: string;
  by: string;
  createdAt: string;
  snapshot: T;
}

export interface PublishFailure {
  at: string;
  scheduledFor: string;
  error: string;
}

/** an unpublished edit of the registration form: questions and every step in order */
export interface FormDraftRecord {
  fields: CustomRegistrationField[];
  flow: FormStepDef[];
  /** "สมัครได้สูงสุดต่อครั้ง" waiting to be published with the form (28 Nov 2026) */
  maxEntries?: number;
  /** the standard set's switches waiting to be published (30 Nov 2026) */
  standard?: StandardFields;
  updatedAt: string;
  updatedBy: string;
}

export interface EventDetailPageVersion extends EventDetailPage {
  version: number;
  publishedAt: string;
  publishedBy: string;
}

export interface RaceEvent {
  /** finisher shirt size asked at registration; undefined = asked (organizer switch not built yet, 26 Nov 2026) */
  finisherShirtEnabled?: boolean;
  /** one unisex cut for every shirt: the form asks no ชาย / หญิง / เด็ก (27 Nov 2026; organizer switch not built yet) */
  shirtUnisex?: boolean;
  /** what a finisher gets: 'shirt' (default, size asked at registration) or 'medal' (nothing to pick) (27 Nov 2026) */
  finisherReward?: 'shirt' | 'medal';
  id: string;
  code: string;
  organizationId: string;
  titleTh: string;
  titleEn: string;
  tagline: string;
  coverMotif: 'mountain' | 'coast' | 'heritage' | 'river' | 'trail';
  coverImageUrl?: string;
  coverImageAlt?: string;
  galleryImageUrls?: string[];
  province: string;
  region: 'เหนือ' | 'กลางและกรุงเทพฯ' | 'อีสาน' | 'ใต้' | 'ตะวันออก';
  venue: string;
  eventDate: string;
  timezone: 'Asia/Bangkok';
  raceType: 'Road Race' | 'Trail' | 'City Fun Run';
  status: EventStatus;
  statusNote?: string;
  totalEventQuota: number;
  /**
   * Seats taken, filled in by the server on every snapshot (1 Dec 2026): entries that are
   * confirmed or still holding a seat (pending_payment not yet expired). Visitors no longer
   * receive other people's registrations, so pages read availability from here.
   */
  seatsUsed?: { total: number; byCategory: Record<string, number> };
  /** how many runners follow the event (server-derived, a number only; 2 Dec 2026) */
  followerCount?: number;
  /** registration opens at this moment (ISO with +07:00); before it the event is announced only
   *  (2 Dec 2026, approved output/announce-follow-mockup). Unset = opens with the first price tier */
  registrationOpensAt?: string;
  /** the most people one registration order may hold (group registration, 28 Nov 2026);
   *  unset = 10, the server never allows more than 20 */
  maxEntriesPerOrder?: number;
  /** the standard set: which runner fields are hidden / asked / required (30 Nov 2026) */
  formStandardFields?: StandardFields;
  /** Organizer switch for the whole-event cap. false = no total cap (per-distance quotas only)
   *  and the total is hidden on public pages. Unset = on (events created before the switch). */
  totalEventQuotaEnabled?: boolean;
  feeBearerPolicy: FeeBearerPolicy;
  editDeadlineDate: string;
  rulesVersion: string;
  kitPickupWindow: string;
  /** kit pickup days (YYYY-MM-DD in the event's time zone); kitPickupWindow keeps the time and
   *  place in words. Unset = the runner-facing state has no "kit pickup" phase (27 Nov 2026) */
  kitPickupFrom?: string;
  kitPickupTo?: string;
  /** the organizer moved race day: eventDate already holds the new day (27 Nov 2026) */
  postponement?: {
    fromDate: string;
    reason: string;
    /** last day a runner may ask for a refund instead of running on the new day */
    refundUntil?: string;
    announcedAt: string;
  };
  /** when the organizer published the official results (27 Nov 2026) */
  resultsAnnouncedAt?: string;
  /** Race kit postal shipping fee set by the organizer (satang). Unset = sandbox sample fee. */
  kitShippingFeeSatang?: number;
  /** runners see how many souvenirs are left, in the sign-up form and the shop (30 Nov 2026; unset =
   *  shown). The race-shirt size table on the event page has its own switch since 2 Dec 2026
   *  (EventCoreText.racepack.showStock, and the size-table piece's showStock) */
  showProductStock?: boolean;
  /** the published page's race-pack switch (EventCoreText.racepack.showStock): true = the size table
   *  shows "ว่าง N ตัว"; unset = hidden (3 Dec 2026, publish used to drop it) */
  racePackShowStock?: boolean;
  registrationPeriodLabel?: string;
  /** Published order and visibility of the sections on the public event page. Unset = default order. */
  detailLayout?: EventDetailLayoutItem[];
  /** Published free blocks referenced by `custom:<id>` entries of detailLayout. */
  detailCustomBlocks?: EventCustomBlock[];
  /** Organizer's unpublished edit of the page (page editor). */
  detailPageDraft?: EventDetailPage & { updatedAt: string; updatedBy: string };
  /** Published settings of the sticky register card. */
  detailRegisterCard?: EventRegisterCardConfig;
  /** 2 = the published page is already made of free blocks (see EventDetailPage.v) */
  detailPageV?: 2 | 3;
  /** the shirts' pictures by size set id, front and back (3 Dec 2026): shown beside the size table on
   *  the event page; a new page version is not published while a set lacks them. Kept apart from the
   *  sets so saving a picture never touches the shirt counts */
  shirtImages?: Record<string, { front?: string; back?: string }>;
  /** the standard blocks' pictures as published (EventCoreText.blockImages) */
  detailBlockImages?: Partial<Record<EventDetailBlockId, PageImage[]>>;
  /** Published versions, newest last (kept to the last 20). */
  detailPageVersions?: EventDetailPageVersion[];
  /** the public page is taken down for now (27 Nov 2026); registrations already made are not touched */
  detailPageHidden?: PublishHold;
  /** a page waiting to go live at a set time; what goes live is the snapshot taken when it was set */
  detailPageSchedule?: PublishSchedule<EventDetailPage>;
  /** the last timed publish that could not go live, kept for the organizer to see */
  detailPageScheduleFailed?: PublishFailure;
  /** the organizer's unpublished edit of the registration form (27 Nov 2026) */
  formDraft?: FormDraftRecord;
  /** registering on the web is paused for now; event status and seats are not touched (27 Nov 2026) */
  formHidden?: PublishHold;
  formSchedule?: PublishSchedule<{ fields: CustomRegistrationField[]; flow: FormStepDef[]; maxEntries?: number; standard?: StandardFields }>;
  formScheduleFailed?: PublishFailure;
  overviewParagraphs?: string[];
  racePackItems?: RacePackItem[];
  /** when the text of a published free-block page was copied back to the fields above (24 Nov 2026) */
  detailTextFromPageAt?: string;
  scheduleItems?: {
    timeLabel: string;
    title: string;
    detail: string;
  }[];
  highlights: string[];
  categories: RaceCategory[];
  shirtStocks: ShirtStock[];
  /** shirt size sets of the event (copies from the organization's library, 1 Dec 2026); missing =
   *  one set made from shirtStocks (see src/utils/shirtSets.ts) */
  shirtSets?: EventShirtSet[];
  /** the Finisher shirt's own size sets, separate from the race shirt (2 Dec 2026, user request
   *  "อยากให้ไซส์เสื้อแข่งกับเสื้อ finisher แยกออกจากกัน"); no stock is counted for them, so every
   *  size has total 0 / reserved 0; missing = the standard ชาย / หญิง / เด็ก tabs */
  finisherSets?: EventShirtSet[];
  /** derived by the server, not stored: the organization's default size sets, for an event with
   *  no sets of its own (the type tabs of the form; the stock stays the event's own) */
  defaultSizeSets?: OrgSizeSet[];
  customSizeChart?: Record<string, ShirtSizeMeasurement>;
  products: EventProduct[];
  customFields?: CustomRegistrationField[];
  activeTemplateId?: string;
  publishedFormVersion?: string;
  formSteps?: RegistrationStepDef[];
  /** the organizer's own registration steps, in order (see OrganizerFormStep) */
  formCustomSteps?: OrganizerFormStep[];
  /** every registration step in order, system parts included (27 Nov 2026, see FormStepDef);
   *  absent = the order built from formCustomSteps (src/data/formFlow.ts) */
  formFlow?: FormStepDef[];
  conditionalRules?: ConditionalRule[];
  formVersionHistory?: EventFormVersionRecord[];
  readinessChecks: ReadinessCheck[];
  officialResultsUrl?: string;
  verifiedPhotoAlbums?: {
    id: string;
    title: string;
    photographerCredit: string;
    photoCount: number;
    externalUrl: string;
  }[];
}

export interface RegistrationRecord {
  id: string;
  regCode: string;
  orderCode: string;
  eventId: string;
  organizationId: string;
  categoryId: string;
  runnerUserId?: string;
  buyerName: string;
  participantNameTh: string;
  participantNameEn: string;
  email: string;
  phoneMasked: string;
  emergencyContact: string;
  shirtSize: ShirtSizeCode;
  /** the event's shirt set the size belongs to, and its name and type as shown when booked
   *  (1 Dec 2026); older entries have none and count against the event's first set */
  shirtSetId?: string;
  shirtSetName?: string;
  shirtSetTypeLabel?: string;
  kitDeliveryMethod?: 'pickup_at_expo' | 'postal_shipping';
  shippingAddressSnapshot?: string;
  /** place in a group order (1 = the order's first entry, which carries the postage and the
   *  souvenirs) and how many people the order holds; unset on single-person orders (28 Nov 2026) */
  orderEntryNo?: number;
  orderEntryCount?: number;
  /** the entry the account owner made for themself (group orders since 28 Nov 2026, every order
   *  since 1 Dec 2026); entries booked before that have no flag */
  orderSelfEntry?: boolean;
  participantSnapshot?: {
    firstName?: string;
    lastName?: string;
    nickname?: string;
    firstNameEn?: string;
    lastNameEn?: string;
    nicknameEn?: string;
    phone?: string;
    /** a friend's own email (registrations for someone else, from 26 Nov 2026) */
    email?: string;
    nationality?: string;
    dateOfBirth?: string;
    gender?: string;
    idType?: 'none' | 'thai_id' | 'passport';
    idNumberMasked?: string;
    emergencyContactName?: string;
    emergencyContactRelation?: string;
    emergencyContactPhone?: string;
    preferredShirtType?: ShirtCutType;
    preferredShirtFit?: ShirtFitType;
  };
  raceResult?: RaceResultSnapshot;
  bibNumber: string | null;
  qrCheckInToken: string;
  acceptedRulesVersion: string;
  /** payment and refund terms accepted at checkout (registrations made from Nov 2026) */
  acceptedPaymentTermsVersion?: string;
  /** PDPA consent to send this entry's personal and health data to the organizer
   *  (registrations made from 27 Nov 2026) */
  acceptedPrivacyVersion?: string;
  marketingConsent: boolean;
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  reservationExpiresAt: string | null;
  registrationStatus: RegistrationStatus;
  paymentStatus: PaymentStatus;
  refundStatus: RefundStatus;
  fulfillmentStatus: FulfillmentStatus;
  fulfillmentUpdatedBy?: string;
  fulfillmentUpdatedAt?: string;
  refundReason?: string;
  snapshotBaseSatang: number;
  snapshotPlatformFeeSatang: number;
  snapshotRunnerFeeSatang: number;
  snapshotOrganizerFeeSatang: number;
  snapshotTotalChargedSatang: number;
  snapshotRefundedSatang: number;
  /** race kit postal fee charged with this entry (part of snapshotTotalChargedSatang, goes to the organizer) */
  snapshotKitShippingSatang?: number;
  customAnswers?: Record<string, string | boolean>;
  formVersionUsed?: string;
  gender?: 'ชาย' | 'หญิง' | 'ไม่ระบุ';
  age?: number;
  ageSnapshot?: RegistrationAgeSnapshot;
  paymentMethod?: 'qr_promptpay' | 'credit_card' | 'mobile_banking';
}

export interface PayoutBatch {
  id: string;
  payoutCode: string;
  organizationId: string;
  eventId: string;
  periodLabel: string;
  scheduledDate: string;
  grossSucceededSatang: number;
  deductedRefundSatang: number;
  deductedOrganizerFeeSatang: number;
  netPayoutSatang: number;
  status: PayoutStatus;
}

export interface AuditLogEntry {
  id: string;
  organizationId: string;
  eventId?: string;
  timestamp: string;
  actorName: string;
  actorRole: string;
  actionSummary: string;
  detailChange: string;
}

/** a runner follows an event to hear when registration opens (2 Dec 2026) */
export interface EventFollow {
  userId: string;
  eventId: string;
  createdAt: string;
}
