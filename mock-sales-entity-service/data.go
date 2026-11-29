package main

// Response types follow sales-entity-service/openapi.yaml, limited to the fields
// the mock fills. Nullable fields are pointers so unset values serialize as null,
// as the real service does.

type User struct {
	ID    *string `json:"id"`
	Name  *string `json:"name"`
	Email *string `json:"email"`
	Title *string `json:"title"`
}

type Address struct {
	BillingCountry *string `json:"billingCountry"`
	BillingCity    *string `json:"billingCity"`
}

type Customer struct {
	ID               string   `json:"id"`
	Name             *string  `json:"name"`
	Industry         *string  `json:"industry"`
	SubIndustry      *string  `json:"subIndustry"`
	SubRegion        *string  `json:"subRegion"`
	SalesRegion      *string  `json:"salesRegion"`
	Address          *Address `json:"address"`
	Owner            *User    `json:"owner"`
	Status           *string  `json:"status"`
	Website          *string  `json:"website"`
	PartnershipLevel *string  `json:"partnershipLevel"`
	AccountType      *string  `json:"accountType"`
	BillingCountry   *string  `json:"billingCountry"`
	ArrNow           *float64 `json:"arrNow"`
	NumberOfOpenOpps *float64 `json:"numberOfOpenOpps"`
	CreatedDate      *string  `json:"createdDate"`
	LastModifiedDate *string  `json:"lastModifiedDate"`
}

type CustomerMinimal struct {
	Name      *string `json:"name"`
	SubRegion *string `json:"subRegion"`
	Owner     *User   `json:"owner"`
}

type OpportunityData struct {
	ID                    string           `json:"id"`
	Name                  *string          `json:"name"`
	CustomerID            string           `json:"customerId"`
	Arr                   *float64         `json:"arr"`
	Owner                 *User            `json:"owner"`
	Customer              *CustomerMinimal `json:"customer"`
	StageName             *string          `json:"stageName"`
	BusinessUnit          *string          `json:"businessUnit"`
	RenewalDelayed        *bool            `json:"renewalDelayed"`
	Invoices              []any            `json:"invoices"`
	SubscriptionLineItems []any            `json:"subscriptionLineItems"`
	ArrType               *string          `json:"arrType"`
	IsWon                 *bool            `json:"isWon"`
	CloseDate             *string          `json:"closeDate"`
	Confidence            *string          `json:"confidence"`
	Amount                *float64         `json:"amount"`
	Probability           *float64         `json:"probability"`
	NextStep              *string          `json:"nextStep"`
	Type                  *string          `json:"type"`
	CurrencyIsoCode       *string          `json:"currencyIsoCode"`
	CreatedDate           *string          `json:"createdDate"`
	IsClosed              *bool            `json:"isClosed"`
	LastModifiedDate      *string          `json:"lastModifiedDate"`
}

type ContactAccount struct {
	ID      *string `json:"id"`
	Name    *string `json:"name"`
	Website *string `json:"website"`
}

type Contact struct {
	ID               *string         `json:"id"`
	Name             *string         `json:"name"`
	FirstName        *string         `json:"firstName"`
	LastName         *string         `json:"lastName"`
	Email            *string         `json:"email"`
	Title            *string         `json:"title"`
	Phone            *string         `json:"phone"`
	Account          *ContactAccount `json:"account"`
	Owner            *User           `json:"owner"`
	IsOwnerActive    bool            `json:"isOwnerActive"`
	IsPrimaryContact bool            `json:"isPrimaryContact"`
	Memberships      []any           `json:"memberships"`
	RelatedAccounts  []any           `json:"relatedAccounts"`
	AccountID        *string         `json:"accountId"`
	MailingCountry   *string         `json:"mailingCountry"`
	CreatedDate      *string         `json:"createdDate"`
	LastModifiedDate *string         `json:"lastModifiedDate"`
	UserActive       bool            `json:"userActive"`
}

type StageChange struct {
	StageName string `json:"stageName"`
	ChangedAt string `json:"changedAt"`
}

type OpportunityStageHistory struct {
	OpportunityID string        `json:"opportunityId"`
	StageName     string        `json:"stageName"`
	CreatedDate   string        `json:"createdDate"`
	Stages        []StageChange `json:"stages"`
}

func s(v string) *string   { return &v }
func n(v float64) *float64 { return &v }
func b(v bool) *bool       { return &v }

// ---------- sample data (fictional) ----------

var (
	alex = &User{ID: s("005DEMO00000001AAA"), Name: s("Alex Morgan"), Email: s("alex.morgan@example.com"), Title: s("Account Executive")}
	sam  = &User{ID: s("005DEMO00000002AAA"), Name: s("Sam Rivera"), Email: s("sam.rivera@example.com"), Title: s("Account Executive")}
)

var customers = []Customer{
	{
		ID: "001DEMO00000001AAA", Name: s("Acme Logistics"), Industry: s("Transportation"), SubIndustry: s("Freight"),
		SalesRegion: s("North America"), SubRegion: s("US East"), BillingCountry: s("United States"),
		Address: &Address{BillingCountry: s("United States"), BillingCity: s("Boston")},
		Owner:   alex, Status: s("Active"), Website: s("https://acme-logistics.example"), AccountType: s("Customer"),
		ArrNow: n(420000), NumberOfOpenOpps: n(2), CreatedDate: s("2023-02-14T09:00:00.000+0000"), LastModifiedDate: s("2026-11-20T10:15:00.000+0000"),
	},
	{
		ID: "001DEMO00000002AAA", Name: s("Globex Bank"), Industry: s("Financial Services"), SubIndustry: s("Banking"),
		SalesRegion: s("EMEA"), SubRegion: s("UK & Ireland"), BillingCountry: s("United Kingdom"),
		Address: &Address{BillingCountry: s("United Kingdom"), BillingCity: s("London")},
		Owner:   sam, Status: s("Active"), Website: s("https://globex-bank.example"), AccountType: s("Customer"),
		ArrNow: n(1150000), NumberOfOpenOpps: n(1), CreatedDate: s("2022-06-01T08:30:00.000+0000"), LastModifiedDate: s("2026-11-25T14:00:00.000+0000"),
	},
	{
		ID: "001DEMO00000003AAA", Name: s("Initech Health"), Industry: s("Healthcare"), SubIndustry: s("Providers"),
		SalesRegion: s("APAC"), SubRegion: s("ANZ"), BillingCountry: s("Australia"),
		Address: &Address{BillingCountry: s("Australia"), BillingCity: s("Sydney")},
		Owner:   alex, Status: s("Prospect"), Website: s("https://initech-health.example"), AccountType: s("Prospect"),
		ArrNow: n(0), NumberOfOpenOpps: n(1), CreatedDate: s("2026-03-10T03:00:00.000+0000"), LastModifiedDate: s("2026-11-18T05:45:00.000+0000"),
	},
}

func minimal(c Customer) *CustomerMinimal {
	return &CustomerMinimal{Name: c.Name, SubRegion: c.SubRegion, Owner: c.Owner}
}

var opportunities = []OpportunityData{
	{
		ID: "006DEMO00000001AAA", Name: s("Acme Logistics - API Platform Renewal"), CustomerID: customers[0].ID, Customer: minimal(customers[0]),
		Owner: alex, StageName: s("Negotiation"), CloseDate: s("2026-12-15"), Arr: n(300000), Amount: n(300000), ArrType: s("Renewal"),
		BusinessUnit: s("Integration"), Confidence: s("70"), Probability: n(70), RenewalDelayed: b(false), IsWon: b(false), IsClosed: b(false),
		NextStep: s("Final pricing review"), Type: s("Renewal"), CurrencyIsoCode: s("USD"),
		Invoices: []any{}, SubscriptionLineItems: []any{}, CreatedDate: s("2026-08-01T09:00:00.000+0000"), LastModifiedDate: s("2026-11-20T10:15:00.000+0000"),
	},
	{
		ID: "006DEMO00000002AAA", Name: s("Acme Logistics - IAM Expansion"), CustomerID: customers[0].ID, Customer: minimal(customers[0]),
		Owner: alex, StageName: s("Discovery"), CloseDate: s("2027-03-31"), Arr: n(120000), Amount: n(120000), ArrType: s("Upsell"),
		BusinessUnit: s("IAM"), Confidence: s("30"), Probability: n(30), RenewalDelayed: b(false), IsWon: b(false), IsClosed: b(false),
		NextStep: s("Technical discovery call"), Type: s("Expansion"), CurrencyIsoCode: s("USD"),
		Invoices: []any{}, SubscriptionLineItems: []any{}, CreatedDate: s("2026-10-05T09:00:00.000+0000"), LastModifiedDate: s("2026-11-12T16:20:00.000+0000"),
	},
	{
		ID: "006DEMO00000003AAA", Name: s("Globex Bank - Open Banking Platform"), CustomerID: customers[1].ID, Customer: minimal(customers[1]),
		Owner: sam, StageName: s("Proposal"), CloseDate: s("2027-01-30"), Arr: n(650000), Amount: n(650000), ArrType: s("New"),
		BusinessUnit: s("Open Banking"), Confidence: s("60"), Probability: n(60), RenewalDelayed: b(false), IsWon: b(false), IsClosed: b(false),
		NextStep: s("Security questionnaire"), Type: s("New Business"), CurrencyIsoCode: s("GBP"),
		Invoices: []any{}, SubscriptionLineItems: []any{}, CreatedDate: s("2026-09-12T08:00:00.000+0000"), LastModifiedDate: s("2026-11-25T14:00:00.000+0000"),
	},
	{
		ID: "006DEMO00000004AAA", Name: s("Globex Bank - Integration Renewal 2026"), CustomerID: customers[1].ID, Customer: minimal(customers[1]),
		Owner: sam, StageName: s("Closed Won"), CloseDate: s("2026-06-30"), Arr: n(500000), Amount: n(500000), ArrType: s("Renewal"),
		BusinessUnit: s("Integration"), Confidence: s("100"), Probability: n(100), RenewalDelayed: b(false), IsWon: b(true), IsClosed: b(true),
		Type: s("Renewal"), CurrencyIsoCode: s("GBP"),
		Invoices: []any{}, SubscriptionLineItems: []any{}, CreatedDate: s("2026-02-01T08:00:00.000+0000"), LastModifiedDate: s("2026-07-02T11:00:00.000+0000"),
	},
	{
		ID: "006DEMO00000005AAA", Name: s("Initech Health - Patient Identity"), CustomerID: customers[2].ID, Customer: minimal(customers[2]),
		Owner: alex, StageName: s("Qualification"), CloseDate: s("2027-05-15"), Arr: n(90000), Amount: n(90000), ArrType: s("New"),
		BusinessUnit: s("IAM"), Confidence: s("20"), Probability: n(20), RenewalDelayed: b(false), IsWon: b(false), IsClosed: b(false),
		NextStep: s("Identify economic buyer"), Type: s("New Business"), CurrencyIsoCode: s("AUD"),
		Invoices: []any{}, SubscriptionLineItems: []any{}, CreatedDate: s("2026-11-01T02:00:00.000+0000"), LastModifiedDate: s("2026-11-18T05:45:00.000+0000"),
	},
}

func contact(id, first, last, email, title, country string, c Customer, primary bool) Contact {
	return Contact{
		ID: s(id), Name: s(first + " " + last), FirstName: s(first), LastName: s(last), Email: s(email), Title: s(title),
		Account: &ContactAccount{ID: s(c.ID), Name: c.Name, Website: c.Website}, AccountID: s(c.ID), Owner: c.Owner,
		IsOwnerActive: true, IsPrimaryContact: primary, Memberships: []any{}, RelatedAccounts: []any{},
		MailingCountry: s(country), CreatedDate: s("2026-01-15T09:00:00.000+0000"), LastModifiedDate: s("2026-11-10T09:00:00.000+0000"), UserActive: true,
	}
}

var contacts = []Contact{
	contact("003DEMO00000001AAA", "Jordan", "Lee", "jordan.lee@acme-logistics.example", "CTO", "United States", customers[0], true),
	contact("003DEMO00000002AAA", "Priya", "Shah", "priya.shah@acme-logistics.example", "Head of Platform Engineering", "United States", customers[0], false),
	contact("003DEMO00000003AAA", "Tom", "Baker", "tom.baker@globex-bank.example", "Chief Architect", "United Kingdom", customers[1], true),
	contact("003DEMO00000004AAA", "Mei", "Chen", "mei.chen@initech-health.example", "IT Director", "Australia", customers[2], true),
}

var stageHistory = map[string]OpportunityStageHistory{
	"006DEMO00000001AAA": {OpportunityID: "006DEMO00000001AAA", StageName: "Negotiation", CreatedDate: "2026-08-01T09:00:00Z", Stages: []StageChange{
		{"Qualification", "2026-08-01T09:00:00Z"}, {"Proposal", "2026-09-10T12:00:00Z"}, {"Negotiation", "2026-11-03T15:30:00Z"},
	}},
	"006DEMO00000002AAA": {OpportunityID: "006DEMO00000002AAA", StageName: "Discovery", CreatedDate: "2026-10-05T09:00:00Z", Stages: []StageChange{
		{"Discovery", "2026-10-05T09:00:00Z"},
	}},
	"006DEMO00000003AAA": {OpportunityID: "006DEMO00000003AAA", StageName: "Proposal", CreatedDate: "2026-09-12T08:00:00Z", Stages: []StageChange{
		{"Qualification", "2026-09-12T08:00:00Z"}, {"Discovery", "2026-09-30T10:00:00Z"}, {"Proposal", "2026-11-20T09:00:00Z"},
	}},
	"006DEMO00000004AAA": {OpportunityID: "006DEMO00000004AAA", StageName: "Closed Won", CreatedDate: "2026-02-01T08:00:00Z", Stages: []StageChange{
		{"Qualification", "2026-02-01T08:00:00Z"}, {"Negotiation", "2026-05-15T10:00:00Z"}, {"Closed Won", "2026-06-28T16:00:00Z"},
	}},
	"006DEMO00000005AAA": {OpportunityID: "006DEMO00000005AAA", StageName: "Qualification", CreatedDate: "2026-11-01T02:00:00Z", Stages: []StageChange{
		{"Qualification", "2026-11-01T02:00:00Z"},
	}},
}
