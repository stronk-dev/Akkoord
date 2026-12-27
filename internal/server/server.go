// Package server wires the HTTP handlers.
package server

import (
	"context"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/sealed"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
	"github.com/stronk-dev/akkoord/internal/webauthn"
	"github.com/stronk-dev/akkoord/web"
)

const sessionCookie = "ak_s"

type server struct {
	// life ends when the Handler closes: every background loop New and the
	// route registrations start selects on it, and Close waits for them
	// (loops) so none outlives the database it reads.
	life     context.Context
	lifeStop context.CancelFunc
	loops    sync.WaitGroup
	// cam: the camera links' hints and start pacing (camera.go).
	cam cameraHub
	// api: the API mux behind the band prefix, for the start page's sub-requests (start.go).
	api              http.Handler
	availabilityUndo sync.Map // member id → *rangeUndo
	reportForm       bool     // the signed-out report form (/melden) is served: Lesbrief links to it
	catalogueDir     string
	// lookupHTTP paces the song lookup hosts for every caller.
	lookupHTTP    *lookupClient
	catalogueWake chan catalogue.Request
	// The catalogue on the storage worker (cataloguework.go).
	catalogueSync chan struct{}
	catalogueTick time.Duration
	catalogueHTTP *http.Client
	catalogueFree func(string) (uint64, bool)
	catRemote     remoteCatalogue

	// The admin connection test (netcheck.go); tests point it elsewhere.
	probeClient *http.Client
	probeBase   func(host string) string
	probing     sync.Mutex
	// The optional version check (versioncheck.go); tests answer in memory.
	versionCheck versionChecker

	catRoute   catalogueRoute
	presenting bandSessions
	st         *store.Store
	app        []byte
	build      string // the bundle's identity (about.go buildID), in the page and /api/status
	assets     *assets
	hub        liveFanout
	streams    *hub // local SSE connections and shutdown signal
	// recordings (recordings.go): "" disables them
	recDir string
	remote recstore.Storage
	// backupS3: the S3 bucket under its backups prefix, when the server
	// has S3 settings (a backup target only once an admin chooses it).
	backupS3 *recstore.S3
	vault    *vaultService
	// s3seal: the codec and storage settings that seal originals placed on
	// the S3 bucket (objectseal.go); nil without S3.
	s3seal *s3Seal
	// sealCount: the last count of sealed and plain objects (objectseal.go).
	sealCount sealCounter
	// sealCountS3: the same for the S3 bucket.
	sealCountS3 sealCounter
	target      string
	// s3raw: the S3 bucket as configured; s3store and s3target: the
	// bucket when it is the second store beside the recordings machine
	// (stores.go). With one store, remote and target are that store.
	s3raw    *recstore.S3
	s3store  recstore.Storage
	s3target string
	// freeStub stands in for the machine's free bytes in tests.
	freeStub func() (int64, bool)
	recMax   int64
	recLocks recLocks
	// a musician's own recordings on the card (cardrec.go)
	cardLocks recLocks
	cardWork  chan int64
	// Recording space admission (recording_space.go).
	recReserve   uint64
	recFree      func(string) (uint64, bool)
	auditRunning atomic.Bool
	admissions   atomic.Int64 // new activities not yet visible in their own durable state
	recAdmission sync.Mutex
	captureLocks [64]sync.Mutex // striped by local draft token, across replay and admission
	// optional ffmpeg (ffmpeg.go, recjobs.go): "" disables the server derivations
	ff        tools
	jobs      *jobRunner
	rates     rateCache   // measured job rates for members' estimates (procview.go)
	retries   retryLimit  // members' retries of failed derivations
	remakes   remakeLimit // members' "make again" of derived files (recfiles.go)
	transfers *jobRunner
	parts     *jobRunner
	stems     *stemsBridge   // the machines' jobs lane (stems.go)
	placement placementCache // duties and job modes (machinelanes.go)
	fakeParts bool
	fakeDelay time.Duration
	posts     postLimit // message posting rate (talk.go)
	// photos and videos of a night (media.go): nil disables them
	media        mediaStorage
	mediaMax     int64  // bytes per file, 0: no limit
	mediaQuota   int64  // bytes per band, 0: no limit
	mediaOrigin  string // separate media host ("" off)
	mediaKeyOnce sync.Once
	mediaSecret  []byte
	mediaLocks   recLocks
	imgSem       chan struct{} // one photo decoded at a time
	// sign-in (credentials.go): the passkey relying party (nil: passkeys off),
	// the public limiter and the password backoff
	rp     *webauthn.RP
	limits *attempts
	// the public watch page's limits, per viewer and stream (watchlimit.go)
	watchLim *watchLimit
	// listenMemo: signed-out listens per address and release this hour, memory only (numbers.go)
	listenMemo listenMemo
	pwFails    backoff
	// Band aanvragen (bandrequests.go): used challenges, requests per client
	reqGuard    requestGuard
	fanGuard    requestGuard // Aanhang worden (fanrequests.go)
	noticeGuard noticeGuard  // Melden without an account (publicnotice.go)
	askGuard    noticeGuard  // Vraag het de band on the public page (publicquestion.go)
	photoGuard  noticeGuard  // Sta jij hierop? and the consent link (publicphotos.go)
	// Avond aanvragen (mediation.go): the same guard for the organiser form
	eveGuard     requestGuard
	followGuard  requestGuard   // the follow form's gate (followgate.go)
	followDrafts followDraftBox // a refused follow form's typed address, for one render
	abuse        shield         // Afweer: disposable addresses, sends per client, bans, Tor (abuse.go)
	organiserMu  sync.RWMutex   // handover vs. status checks and subsequent actions
	// public band pages (publicpage.go): -public-pages=false switches them off
	publicOff    bool
	previewCards releaseCardCache
	watchCards   watchCards
	bandCards    releaseCardCache // band page link previews (bandcard.go), by band
	// data rights and health (datarights.go): the file the backup job touches
	backupStamp string
	opsKickCh   chan struct{}                  // a sweep of the operator's notices is wanted (opsnotices.go)
	opsMu       sync.Mutex                     // one sweep at a time
	opsDisks    func(context.Context) []string // tests: the full disks (nil: fullDisks)
	faultMu     sync.Mutex                     // module faults (opsfaults.go)
	faultCache  map[string]opsFault            // nil until read from server_settings
	backups     *backupService
	// browser notifications (push.go): the Web Push dispatcher; pushAllow and
	// pushRetry are for tests (which endpoints, how long between tries)
	push      *pusher
	pushAllow func(*url.URL) bool
	pushRetry []time.Duration
	pushNow   func() time.Time // tests: the clock of the night hold
	// The machine link (machines.go): the listener's addresses, the open
	// link, and for tests the client certificate lifetime and renewal window.
	machineAddrs []netip.AddrPort
	firstStart   *firstStart
	machineAdv   []netip.AddrPort // -machines-advertise (machineadvertise.go)
	machines     *machineLink
	moves        *replaceService // Vervangen door (machinereplace.go)
	machineTimes *[2]time.Duration
	// e-mail (mail.go): the mailer; the relay from the server's environment,
	// extra trusted roots, and for tests the sender, clock and short waits
	mail      *mailer
	mailEnv   *mailSettings
	mailRoots *x509.CertPool
	mailSend  func(context.Context, mail.Config, mail.Message) error
	mailNow   func() time.Time
	mailFast  bool
	mailDNS   txtResolver // Domein controleren (mail_domain.go); nil = the system resolver
	// provider secrets at rest (internal/sealed): the key file next to the
	// database; a member's own Spotify link (spotify.go)
	fw      fwLink
	box     *sealed.Box
	spotify spotifyLink
	// Verhuizen in the app (moveapp.go): the move steps, the folder for
	// bundles and uploads, one packing at a time.
	moveMk  func(*sql.DB, string) MoveRunner
	moveRun MoveRunner
	moveDir string
	packMu  sync.Mutex
	// The direct hand-off (movedirect.go): the verifier of the other
	// server's signed requests, and the sends an admin's tap started.
	direct moveDirect
}

// Handler is the app; Close ends open live streams and running ffmpeg jobs so
// a shutdown is not held up.
type Handler struct {
	http.Handler
	hub  *hub
	jobs *jobRunner
	push *pusher
}

func (h Handler) Close() {
	s := h.jobs.s
	s.lifeStop()
	h.hub.close()
	s.machines.close()
	done := make(chan struct{})
	go func() {
		h.jobs.close()
		s.loops.Wait()
		if s.mail != nil {
			s.mail.wg.Wait()
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(closeWait):
		slog.Warn("shutdown: background work still running", "after", closeWait)
	}
}

// closeWait bounds how long Close waits for the background work to stop.
const closeWait = 10 * time.Second

// loop runs f in the background until the server closes; Close waits for it.
func (s *server) loop(f func()) {
	s.loops.Add(1)
	go func() {
		defer s.loops.Done()
		f()
	}()
}

// New returns the root handler.
// appPagePatterns: every path the client routes (main.ts route(), talkview.ts,
// sceneview.ts, prikbord.ts) that is not served by a handler of its own. Routing
// is client-side; the server only has to answer a reload or a copied link with
// the app. TestEveryClientRouteReloads keeps this list in step with the client.
var appPagePatterns = []string{"/{$}", "/vandaag", "/sessies", "/liedjes", "/liedjes/{id}", "/grepen", "/band", "/band/videos", "/band/leden", "/band/bandpagina", "/band/instellingen", "/band/leerlijst", "/band/afspraken", "/band/kroniek", "/afscheid", "/ik", "/ik/profiel", "/ik/instellingen", "/ik/account", "/ik/agenda", "/ik/privacy", "/ik/muzikantkaart", "/ik/uitnodigen", "/ik/wiebetaaldwat", "/ik/geld", "/ik/opnames", "/ik/invalwerk", "/ik/aantekeningen", "/setlijsten", "/setlijsten/{id}", "/planner", "/planner/{month}", "/planner/week/{day}", "/band/statistiek", "/band/podiumplan", "/band/podium", "/band/pot", "/band/geld", "/band/spullen", "/oefenen", "/opnames", "/opnames/{id}", "/opnames/{id}/{sub}", "/opnames/sessie/{night}/bewerken", "/repetitie/{id}", "/afspraak/{id}", "/afspraak/los/{id}", "/live/{id}", "/i/{token}", "/i/{band}/{token}", "/d/{token}", "/s/{token}", "/overleg", "/overleg/{id}", "/overleg/ruimte/{id}", "/overleg/nieuw/{id}", "/ruimte/{token}", "/agenda", "/agenda/geweest", "/overleg/band/{id}", "/overleg/plein/{id}", "/overleg/prikbord/{sub}", "/overleg/prikbord/{id}/bewerken", "/overleg/scene/{id}", "/scene", "/scene/{sub}", "/scene/{sub}/{id}", "/scene/spelen/wil-spelen/nieuw", "/scene/spelen/support/nieuw", "/scene/bands/{id}/r/{rid}", "/scene/bands/{id}/bericht/{pid}", "/scene/muzikanten/{id}/r/{rid}", "/scene/muzikanten/{id}/bericht/{pid}", "/scene/prikbord/{id}/bewerken", "/scene/spelen/bericht/{id}", "/scene/spelen/bericht/{id}/bewerken", "/aanvragen", "/aanhang/{slug}", "/avond", "/avond/{code}", "/hulp"}

func New(db *sql.DB, opts ...Option) http.Handler {
	page, err := fs.ReadFile(web.Files, web.App)
	if err != nil {
		panic("embedded app missing: " + err.Error())
	}
	a := loadAssets()
	streams := newHub()
	s := &server{st: &store.Store{DB: db}, assets: a, hub: streams, streams: streams, build: buildID(page, a)}
	s.life, s.lifeStop = context.WithCancel(context.Background())
	s.recReserve, s.recFree = diskReserve, diskFree
	s.app = []byte(strings.Replace(string(a.rewrite(page)), "__BUILD__", s.build, 1))
	for _, o := range opts {
		if o != nil {
			o(s)
		}
	}
	s.setupStores()
	s.initFirstStart()
	s.initMoves()
	s.st.BroadcastVisible = s.visibleLiveNotice
	s.st.ReplayVisible = s.visibleReplayNotice
	s.st.BroadcastChanged = func(account int64) { s.hub.publishAccount(account, liveEvent{Type: "changed", Topic: "notices"}) }
	s.initSpotify()
	s.jobs = newJobRunner(s)
	if s.recDir != "" && s.remote != nil {
		s.transfers = newJobRunner(s)
		s.transfers.kinds = []string{"storage"}
		s.transfers.runner = store.LocalRunner{Store: s.st, ID: "storage", Limit: 1, Kinds: s.transfers.kinds}
	}
	if s.vault != nil && s.vault.storage != nil {
		s.startVault()
	}
	// The backup loop runs on every server: a folder on this server can
	// hold backups too (backupfolder.go).
	s.startBackups()
	if len(s.machineAddrs) > 0 {
		s.startMachines()
		s.startReplace()
	} else if err := s.st.SetMachinesListen(context.Background(), nil); err != nil {
		slog.Error("machine listener: clearing its addresses failed", "err", err)
	} else if err := s.st.SetMachinesAdvertiseFixed(context.Background(), nil); err != nil {
		slog.Error("machine listener: clearing its advertised address failed", "err", err)
	}
	if s.recDir != "" {
		s.startFileMaintenance()
		s.startCardWork()
		s.startParts()
	}
	s.push = newPusher(s)
	s.mail = newMailer(s)
	s.startFrameworks()
	s.startDecisions()
	if s.transfers != nil {
		s.transfers.wg.Add(1)
		go s.transfers.work()
	}
	// Without ffmpeg the loop still removes locations (mclean) and
	// schedules alignment for machines.
	if s.ffEnabled() || s.media != nil || s.recDir != "" {
		s.jobs.start()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /assets/{file}", a.serve)
	mux.HandleFunc("GET /brand/{file}", serveBrand)
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) { r.SetPathValue("file", "favicon.ico"); serveBrand(w, r) })
	mux.HandleFunc("GET /manifest.webmanifest", serveManifest)
	mux.HandleFunc("GET /sw.js", serveSW(a.serviceWorker()))
	mux.HandleFunc("GET /.well-known/security.txt", serveSecurityTxt)
	s.firstStartRoutes(mux)
	node := &fed.Node{Keys: &fed.Keys{DB: db}, Operator: func(ctx context.Context) fed.Operator {
		a := s.st.About(ctx)
		return fed.Operator{Name: a.OperatorName, Contact: a.OperatorContact}
	}}
	if s.rp != nil {
		node.Origin = s.rp.Origin
	}
	if _, err := node.Keys.Current(context.Background()); err != nil {
		slog.Error("server identity unavailable", "err", err)
		mux.HandleFunc("GET "+fed.WellKnownPath, func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
		})
	} else {
		mux.HandleFunc("GET "+fed.WellKnownPath, node.ServeWellKnown)
	}

	// One app; routing is client-side. /i/<token> (invite) and /s/<token>
	// (share) are handled by the app too.
	for _, p := range appPagePatterns {
		mux.HandleFunc("GET "+p, s.appPage)
	}
	// Every app page also lives under its band: /b/{slug}/liedjes/12 (docs/BANDS.md).
	mux.HandleFunc("GET /b/{slug}", s.appPage)
	mux.HandleFunc("GET /b/{slug}/{rest...}", s.appPage)
	// The link preview image of every app page (appcard.go).
	mux.HandleFunc("GET /og/akkoord.jpg", serveAppCard)
	// Old songs page URLs.
	mux.HandleFunc("GET /songs", redirect("/liedjes"))
	mux.HandleFunc("GET /songs/{id}", func(w http.ResponseWriter, r *http.Request) {
		redirect("/liedjes/"+url.PathEscape(r.PathValue("id")))(w, r)
	})

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := db.PingContext(r.Context()); err != nil {
			http.Error(w, "db unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write([]byte("ok " + version.Version + "\n"))
	})

	// Public API (no session).
	proxy, _ := netip.ParseAddr(os.Getenv("AKKOORD_TRUSTED_PROXY"))
	limits := &attempts{proxy: proxy, refuse: s.abuseSignin, tripped: s.abuseLockout}
	s.limits = limits
	s.watchLim = newWatchLimit(proxy, sync.OnceValue(func() []byte { return s.st.RequestSecret(contextBG()) })) // the watch page's limits (watchlimit.go)
	mux.HandleFunc("GET /api/invites/{token...}", limits.limit(s.getInvite))
	mux.HandleFunc("POST /api/claim", limits.limit(s.claim))
	mux.HandleFunc("POST /api/join", limits.limit(s.join))
	mux.HandleFunc("GET /api/s/{token}", limits.limit(s.getShared))
	mux.HandleFunc("GET /cal/{file}", limits.limit(s.calendar))
	mux.HandleFunc("GET /podiumplan/{token}", limits.limit(s.oldPlotLink))
	mux.HandleFunc("GET /optreden/{token}", limits.limit(s.gigLink))
	mux.HandleFunc("POST /optreden/{token}", limits.limit(s.claimCrewLink))
	mux.HandleFunc("GET /optreden/{token}/agenda.ics", limits.limit(s.gigLinkICS))
	mux.HandleFunc("GET /optreden/{token}/referentie/{song}", limits.limit(s.publicBriefRef))
	mux.HandleFunc("POST /optreden/{token}/antwoord", limits.limit(s.publicBriefAnswer))
	mux.HandleFunc("POST /optreden/{token}/tekst", limits.limit(s.publicBriefText))
	s.setLinkRoutes(mux, limits) // M21: a set's group link (setlink.go)
	mux.HandleFunc("GET /lesbrief/{token}", limits.limit(s.publicLesson))
	mux.HandleFunc("GET /lesbrief/{token}/opname/{n}", limits.limit(s.publicLessonTake))
	s.lessonInboxRoutes(mux) // a pupil's take to the teacher (lessoninbox.go)

	mux.HandleFunc("POST /api/recover", limits.limit(s.recoverAccount))
	mux.HandleFunc("GET /koppel/{code}", s.page(s.app)) // pairing: the URL in the QR on the waiting device

	// Member API.
	mux.Handle("GET /api/account", s.auth(s.account))
	mux.Handle("GET /api/me/notifications", s.auth(s.notificationPrefs))
	mux.Handle("PUT /api/me/notifications", s.auth(s.notificationPrefs))
	mux.Handle("GET /api/me/week", s.auth(s.weekOverview))
	mux.Handle("DELETE /api/devices/{ref}", s.auth(s.revokeDevice))
	mux.Handle("POST /api/account/preview", s.auth(s.previewRecovery))
	mux.Handle("POST /api/account/activate", s.auth(s.activateRecovery))
	mux.Handle("GET /api/requests", s.auth(s.requests))
	mux.Handle("POST /api/requests/{id}", s.auth(s.decide))
	mux.Handle("GET /api/personal-joins", s.auth(s.personalJoins))
	mux.Handle("POST /api/personal-joins/{id}/refuse", s.auth(s.refusePersonal))
	mux.Handle("GET /api/links", s.auth(s.links))
	mux.Handle("DELETE /api/links/{ref}", s.auth(s.revoke))
	mux.Handle("GET /api/me", s.auth(s.getMe))
	s.broadcastRoutes(mux, limits)
	s.cameraRoutes(mux, limits)
	s.publicWatchRoutes(mux, limits)
	mux.Handle("GET /api/live", s.auth(s.liveStream))
	mux.Handle("GET /api/ink/{song}", s.auth(s.getInk))
	mux.Handle("PUT /api/ink/{song}/{layer}", s.auth(s.putInk))
	mux.Handle("PUT /api/ink/{song}/private", s.auth(s.putPrivateInk))
	mux.Handle("GET /api/ink/{song}/erased", s.auth(s.getInkErased))
	mux.Handle("POST /api/ink/{song}/erased/restore", s.auth(s.restoreInkErased))
	mux.Handle("GET /api/margin/{song}", s.auth(s.getMargin))
	mux.Handle("POST /api/margin/{song}", s.auth(s.addMargin))
	mux.Handle("PUT /api/margin/{song}/{id}", s.auth(s.putMargin))
	mux.Handle("DELETE /api/margin/{song}/{id}", s.auth(s.deleteMargin))
	mux.Handle("POST /api/live", s.auth(s.livePost))
	mux.Handle("GET /api/live/sessions", s.auth(s.bandSession))
	mux.Handle("POST /api/live/sessions", s.auth(s.bandSession))
	mux.Handle("PATCH /api/me", s.auth(s.patchMe))
	mux.Handle("GET /api/me/rekening", s.auth(s.getMyIBAN))
	mux.Handle("PUT /api/me/rekening", s.auth(s.putMyIBAN))
	mux.Handle("GET /api/me/settings", s.auth(s.getSettings))
	mux.Handle("PUT /api/me/settings", s.auth(s.putSettings))
	mux.Handle("GET /api/band", s.auth(s.getBand))
	mux.Handle("PATCH /api/band", s.auth(s.patchBand))
	mux.Handle("PUT /api/band/klaar-na", s.auth(s.putKlaarAfter)) // Klaar na repetities (M24)
	mux.Handle("GET /api/band/logo", s.auth(s.getBandLogo))
	mux.Handle("PUT /api/band/logo", s.auth(s.putBandLogo))
	mux.Handle("DELETE /api/band/logo", s.auth(s.deleteBandLogo))
	mux.Handle("GET /api/band/photo", s.auth(s.getBandPhoto))
	mux.Handle("PUT /api/band/photo", s.auth(s.putBandPhoto))
	mux.Handle("DELETE /api/band/photo", s.auth(s.deleteBandPhoto))
	mux.Handle("POST /api/logout", s.auth(s.logout))
	mux.Handle("GET /api/members", s.auth(s.listMembers))
	mux.Handle("POST /api/invites", s.auth(s.createInvite))
	mux.Handle("POST /api/members", s.auth(s.addSeat))                         // Iemand zonder account (A2 M39, seatclaim.go)
	mux.Handle("POST /api/members/{id}/seat-claim", s.auth(s.createSeatClaim)) // seatclaim.go
	mux.Handle("GET /api/approvals", s.auth(s.listApprovals))
	mux.Handle("POST /api/approvals/{id}", s.auth(s.decideApproval))
	mux.Handle("POST /api/band/leave", s.auth(s.leaveBand))
	mux.Handle("PUT /api/members/{id}/tier", s.auth(s.setMemberTier))
	mux.Handle("POST /api/devices", s.auth(s.createDeviceLink))
	mux.Handle("DELETE /api/members/{id}", s.auth(s.removeMember))
	mux.Handle("GET /api/members/{id}/print", s.auth(s.getPrintFor))
	mux.Handle("GET /api/members/{id}/avatar", s.auth(s.getAvatar))
	mux.Handle("PUT /api/members/{id}/avatar", s.auth(s.putAvatar))
	mux.Handle("DELETE /api/members/{id}/avatar", s.auth(s.deleteAvatar))
	mux.Handle("GET /api/sheets", s.auth(s.listSheets))
	mux.Handle("POST /api/sheets", s.auth(s.createSheet))
	mux.Handle("GET /api/sheets/{id}", s.auth(s.getSheet))
	mux.Handle("PUT /api/sheets/{id}", s.auth(s.putSheet))
	mux.Handle("DELETE /api/sheets/{id}", s.auth(s.deleteSheet))
	mux.Handle("POST /api/sheets/{id}/share", s.auth(s.shareSheet))
	mux.Handle("GET /api/songroles", s.auth(s.songRoles))
	mux.Handle("GET /api/songroles/{id}", s.auth(s.songRoles))
	mux.Handle("PUT /api/songroles/{id}", s.auth(s.songRoles))
	mux.Handle("GET /api/setlists", s.auth(s.listSetlists))
	mux.Handle("POST /api/setlists", s.auth(s.createSetlist))
	mux.Handle("GET /api/setlists/{id}", s.auth(s.getSetlist))
	mux.Handle("PUT /api/setlists/{id}", s.auth(s.putSetlist))
	mux.Handle("DELETE /api/setlists/{id}", s.auth(s.deleteSetlist))
	mux.Handle("POST /api/setlists/{id}/copy", s.auth(s.copySetlist))
	mux.Handle("POST /api/setlists/{id}/seen", s.auth(s.seenSetlist))
	mux.Handle("GET /api/setlists/{id}/skips", s.auth(s.setSkips))
	mux.Handle("POST /api/setlists/{id}/skips", s.auth(s.postSetSkips))
	// Begin hier (startbegin.go): Niet meer tonen per membership or per list
	// without a band, Hulp's list to show again, and the marks the app reports.
	mux.Handle("PUT /api/begin/hidden", s.auth(s.putBeginHidden))
	mux.Handle("GET /api/me/begin/hidden", s.auth(s.getMyBeginHidden))
	mux.Handle("PUT /api/me/begin/hidden", s.auth(s.putMyBeginHidden))
	mux.Handle("POST /api/me/begin/mark", s.auth(s.postBeginMark))
	s.crewRoutes(mux)
	mux.Handle("GET /api/gear", s.auth(s.gear))
	mux.Handle("POST /api/gear", s.auth(s.gear))
	mux.Handle("GET /api/planner", s.auth(s.getPlanner))
	mux.Handle("PUT /api/planner/availability", s.auth(s.putAvailability))
	mux.Handle("POST /api/planner/confirm", s.auth(s.confirmAvailability))
	mux.Handle("GET /api/planner/open", s.auth(s.plannerOpen))
	mux.Handle("POST /api/planner/seen", s.auth(s.plannerSeen))
	mux.Handle("PUT /api/planner/roles", s.auth(s.putRoles(false)))
	mux.Handle("PUT /api/planner/required", s.auth(s.putRoles(true)))
	// /api/sessions is the alias of /api/nights for one release (S96 B3).
	mux.Handle("GET /api/sessions", s.auth(s.nightIndex))
	s.padRoutes(mux)
	mux.Handle("GET /api/sessions/resolve", s.auth(s.resolveNight))
	s.nightRoutes(mux)
	mux.Handle("GET /api/planner/events/{id}", s.auth(s.getPlannerEvent))
	mux.Handle("GET /api/planner/events/{id}/songs", s.auth(s.eventSongs)) // the songs of the date (M23)
	mux.Handle("GET /api/planner/events/{id}/ics", s.auth(s.eventICS))     // one date as a calendar entry (W32)
	mux.Handle("POST /api/planner/events", s.auth(s.createEvent))
	mux.Handle("PUT /api/planner/events/{id}", s.auth(s.putEvent))
	mux.Handle("DELETE /api/planner/events/{id}", s.auth(s.deleteEvent))
	mux.Handle("GET /api/planner/events/{id}/series", s.auth(s.eventSeries))
	mux.Handle("PUT /api/planner/events/{id}/state", s.auth(s.putEventState))
	mux.Handle("PUT /api/planner/events/{id}/lineup", s.auth(s.putEventLineup))
	mux.Handle("PUT /api/planner/lineup", s.auth(s.putBandLineup))
	mux.Handle("POST /api/planner/events/{id}/lineup/take", s.auth(s.takeOverPart))
	mux.Handle("POST /api/planner/events/{id}/lineup/ask", s.auth(s.askOnPart))
	mux.Handle("GET /api/planner/events/{id}/briefs", s.auth(s.briefLinks))
	mux.Handle("POST /api/planner/events/{id}/briefs", s.auth(s.createBriefLink))
	mux.Handle("DELETE /api/planner/events/{id}/briefs/{ref}", s.auth(s.revokeBriefLink))
	mux.Handle("GET /api/setlists/{id}/lesbrief", s.auth(s.lessonBriefs))
	mux.Handle("POST /api/setlists/{id}/lesbrief", s.auth(s.createLessonBrief))
	mux.Handle("PUT /api/setlists/{id}/lesbrief/{ref}", s.auth(s.putLessonGrips))
	mux.Handle("PUT /api/setlists/{id}/lesbrief/{ref}/oefenen", s.auth(s.putLessonPractice))
	mux.Handle("POST /api/setlists/{id}/lesbrief/voorbeeld", s.auth(s.previewLesson))
	mux.Handle("DELETE /api/setlists/{id}/lesbrief/{ref}", s.auth(s.revokeLessonBrief))
	mux.Handle("GET /api/stageplot", s.auth(s.getStagePlot))
	mux.Handle("PUT /api/stageplot", s.auth(s.putStagePlot))
	mux.Handle("POST /api/stageplot/links", s.auth(s.createPlotLink))
	mux.Handle("DELETE /api/stageplot/links/{ref}", s.auth(s.revokePlotLink))
	mux.Handle("GET /api/songs/{id}/files", s.auth(s.listSongFiles))
	mux.Handle("POST /api/songs/{id}/files", s.auth(s.addSongFile))
	mux.Handle("GET /api/songs/{id}/files/{fid}", s.auth(s.getSongFile))
	mux.Handle("DELETE /api/songs/{id}/files/{fid}", s.auth(s.deleteSongFile))
	mux.Handle("PUT /api/songs/{id}/files/{fid}", s.auth(s.replaceSongFile))
	mux.Handle("GET /api/readings", s.auth(s.listReadings))
	mux.Handle("PUT /api/songs/{id}/reading", s.auth(s.putReading))
	mux.Handle("POST /api/planner/feed", s.auth(s.createFeed))
	mux.Handle("DELETE /api/planner/feed", s.auth(s.deleteFeed))
	s.potRoutes(mux)   // pot.go: the band pot, shared costs, shared rooms
	s.needsRoutes(mux) // needs.go: what the band needs from a rehearsal room
	mux.Handle("GET /api/played/rehearsal/{id}/review", s.auth(s.reviewRehearsal))
	mux.Handle("POST /api/played/rehearsal/{id}/review", s.auth(s.reviewRehearsal))
	mux.Handle("GET /api/played", s.auth(s.listPlayed))
	mux.Handle("POST /api/played", s.auth(s.createPlayed))
	mux.Handle("GET /api/played/{id}", s.auth(s.getPlayed))
	mux.Handle("PUT /api/played/{id}", s.auth(s.putPlayed))
	mux.Handle("DELETE /api/played/{id}", s.auth(s.deletePlayed))
	mux.Handle("POST /api/played/{id}/reset", s.auth(s.resetPlayed))
	mux.Handle("POST /api/played/{id}/adopt", s.auth(s.adoptPlayed))
	mux.Handle("GET /api/offline", s.auth(s.offlineIndex))
	mux.Handle("GET /api/songs", s.auth(s.listSongs))
	mux.Handle("POST /api/chord-search", s.auth(searchChords))
	s.catalogueRoutes(mux)
	s.accountInviteRoutes(mux) // accountinvites.go: musicians invite musicians (Ik → Uitnodigen)
	s.songLookupRoutes(mux)
	s.spotifyRoutes(mux)
	mux.Handle("POST /api/songs", s.auth(s.createSong))
	mux.Handle("POST /api/songs/samples", s.auth(s.addSamples))      // samples.go
	mux.Handle("DELETE /api/songs/samples", s.auth(s.removeSamples)) // samples.go
	s.alignmentRoutes(mux)
	s.songTagRoutes(mux) // songtags.go: the band's labels on songs (E87)
	s.reserveRoutes(mux) // reserve.go: the band's Achter de hand list (W74)
	mux.Handle("GET /api/songs/{id}", s.auth(s.getSong))
	mux.Handle("PUT /api/songs/{id}", s.auth(s.putSong))
	mux.Handle("PATCH /api/songs/{id}", s.auth(s.patchSong))
	mux.Handle("POST /api/songs/{id}/sheet", s.auth(s.createSongSheet))
	mux.Handle("POST /api/songs/{id}/share", s.auth(s.shareSong))
	mux.Handle("DELETE /api/songs/{id}", s.auth(s.deleteSong))
	mux.Handle("GET /api/songs/{id}/revisions", s.auth(s.listRevisions))
	mux.Handle("GET /api/songs/{id}/versions", s.auth(s.listVersions)) // versions.go
	mux.Handle("POST /api/songs/{id}/versions", s.auth(s.forkVersion))
	mux.Handle("PATCH /api/songs/{id}/versions/{vid}", s.auth(s.patchVersion))
	mux.Handle("DELETE /api/songs/{id}/versions/{vid}", s.auth(s.deleteVersion))
	mux.Handle("PUT /api/songs/{id}/band", s.auth(s.putBandVersion))
	mux.Handle("GET /api/songs/{id}/merge", s.auth(s.mergePreview))
	mux.Handle("POST /api/songs/{id}/merge", s.auth(s.mergeSongs))
	mux.Handle("POST /api/merges/{mid}/undo", s.auth(s.undoMerge))
	mux.Handle("GET /api/songs/{id}/myview", s.auth(s.getMyView))
	mux.Handle("PUT /api/songs/{id}/myview", s.auth(s.putMyView))
	mux.Handle("GET /api/myviews", s.auth(s.listMyViews))
	mux.Handle("GET /api/mysounds", s.auth(s.listMySounds))
	mux.Handle("PUT /api/songs/{id}/mysound", s.auth(s.putMySound))
	mux.Handle("POST /api/songs/cuename", s.auth(s.renameCueName))
	mux.Handle("GET /api/songs/{id}/revisions/{rid}", s.auth(s.getRevision))
	mux.Handle("POST /api/songs/{id}/revisions/{rid}/restore", s.auth(s.restoreRevision))
	mux.Handle("GET /api/practice", s.auth(s.getPractice))
	mux.Handle("POST /api/practice/drills", s.auth(s.postDrill))
	mux.Handle("POST /api/practice/work", s.auth(s.postWork))
	mux.Handle("POST /api/practice/work/sync", s.auth(s.syncWork))
	mux.Handle("PUT /api/practice/work/order", s.auth(s.putWorkOrder))
	mux.Handle("PATCH /api/practice/work/{id}", s.auth(s.patchWork))
	mux.Handle("DELETE /api/practice/work/{id}", s.auth(s.deleteWork))
	s.recordingRoutes(mux)
	s.recFileRoutes(mux)
	s.sessionRoutes(mux)
	s.libraryRoutes(mux)
	s.overlegRoutes(mux)
	s.talkRoutes(mux, limits)
	s.searchRoutes(mux)
	s.mediaRoutes(mux)
	s.lineupRoutes(mux)
	s.memoriamRoutes(mux)
	s.bandCloseRoutes(mux)

	s.bandRoutes(mux, limits)
	s.bandPageRoutes(mux)
	s.cardRecRoutes(mux)
	s.ownRecRoutes(mux)
	s.ownNotesLeftRoutes(mux) // Ik → Eigen aantekeningen (ownnotesleft.go, E93)
	s.carryRoutes(mux)        // Ik → Instellingen → Als de band verhuist (carry.go, V14)
	s.releaseRoutes(mux)      // releases (releases.go)
	s.postRoutes(mux)         // a band's channel: posts and replies (posts.go)
	s.publicRoutes(mux, proxy)
	s.credentialRoutes(mux, limits)
	s.reclaimRoutes(mux, limits)
	s.recoverRoutes(mux, limits)
	s.adminRoutes(mux, limits)
	s.aboutRoutes(mux)
	s.trustRoutes(mux)
	s.requestRoutes(mux, limits)
	s.mediationRoutes(mux, limits)                   // the mediated evening: /avond, Bemiddeling, Boekbaar (mediation.go)
	s.questionRoutes(mux, limits)                    // booking paths end somewhere: a question's status, prefill, plot (questionstatus.go)
	s.billRoutes(mux)                                // one evening, two bands (doublebill.go)
	s.sceneRoutes(mux)                               // social events and open jams (social.go)
	mux.HandleFunc("GET /api/regions", s.getRegions) // the one region list (regions.go)
	s.wbwRoutes(mux)                                 // Wie betaalde wat (wbw.go)
	s.dataRoutes(mux)
	s.pushRoutes(mux)         // browser notifications (push.go)
	s.prikbordRoutes(mux)     // the prikbord and saved searches (prikbord.go)
	s.gesprekRoutes(mux)      // 1-on-1s across bands (gesprekken.go)
	s.invallerRoutes(mux)     // Invaller zoeken, the invallerlijst, the jam-oproep (invaller.go)
	s.repertoireRoutes(mux)   // repertoire answers: the band's opt-in, Nummers die ik ken (repertoire.go)
	s.momentRoutes(mux)       // moment cards (moments.go)
	s.tourRoutes(mux)         // the tour's progress (tour.go)
	s.helpRoutes(mux)         // Hoe werkt dit? per place (help.go)
	s.planRoutes(mux)         // the band's plan and use, asking for another plan (plans.go)
	s.mailRoutes(mux, limits) // e-mail (mail.go)
	s.invallerEndRoutes(mux)
	s.startRoutes(mux)         // the start page, Vandaag (start.go)
	s.overzichtRoutes(mux)     // Ik → Overzicht (overzicht.go)
	s.invalwerkRoutes(mux)     // Ik → Invalwerk (invalwerk.go)
	s.bandOverzichtRoutes(mux) // Band → Overzicht (bandoverzicht.go)
	s.moveRoutes(mux)          // a band that moved between servers: the resolver (moves.go)
	s.moveAppRoutes(mux)       // Verhuizen in the app (moveapp.go)
	s.api = bandPrefix(mux)
	s.loop(s.sweepReclaims)
	s.loop(s.sweepMoves)
	s.opsKickCh = make(chan struct{}, 1)
	s.loop(s.watchOps)        // the server calls its admins (opsnotices.go)
	s.loop(s.watchVersion)    // the optional version check, off by default (versioncheck.go)
	s.loop(s.watchAbuseLists) // the optional abuse lists, off by default (abuse.go)

	// A Lesbrief links to the signed-out report form only where it exists.
	if rq, err := http.NewRequest("GET", "/melden", nil); err == nil {
		_, pat := mux.Handler(rq)
		s.reportForm = pat != "" && pat != "/"
	}
	return Handler{Handler: securityHeaders(s.trapGate(s.closedGate(s.movedGate(bandPrefix(csrf(s.unknownPage(mux))))))), hub: s.streams, jobs: s.jobs, push: s.push}
}

// serveBrand serves logo, favicons and app icons. Names are stable, so cache
// for a week rather than forever.
func serveBrand(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	b, err := fs.ReadFile(web.Files, "brand/"+name)
	if err != nil || strings.Contains(name, "/") {
		http.NotFound(w, r)
		return
	}
	ct := map[string]string{".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"}[path.Ext(name)]
	if ct == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=604800")
	w.Write(b)
}

const manifest = `{"name":"Akkoord","short_name":"Akkoord","start_url":"/","scope":"/","display":"standalone",
"background_color":"#fff7ec","theme_color":"#2a1d16","lang":"nl",
"share_target":{"action":"/liedjes","method":"GET","params":{"title":"vtitle","text":"vtext","url":"vurl"}},
"icons":[{"src":"/brand/icon-192.png","sizes":"192x192","type":"image/png"},{"src":"/brand/icon-512.png","sizes":"512x512","type":"image/png"},
{"src":"/brand/favicon.svg","sizes":"any","type":"image/svg+xml"}]}`

func serveManifest(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/manifest+json")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Write([]byte(manifest))
}

func redirect(to string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, to, http.StatusMovedPermanently) }
}

func (s *server) page(b []byte) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		// no-transform: keep Cloudflare (Rocket Loader, minify) away from our scripts.
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Write(b)
	}
}

// unknownPage answers a browser's GET for an address no route knows with the
// app shell and status 404: the app then shows its own not-found page with a
// way back (UX §4an "a typo in a shared address"). API paths keep their JSON
// 404, and fetches that do not ask for HTML (scripts, images) stay plain.
func (s *server) unknownPage(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) &&
			!strings.HasPrefix(r.URL.Path, "/api/") &&
			strings.Contains(r.Header.Get("Accept"), "text/html") {
			if _, pat := mux.Handler(r); pat == "" {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache, no-transform")
				w.WriteHeader(http.StatusNotFound)
				if r.Method == http.MethodGet {
					w.Write(s.app)
				}
				return
			}
		}
		traced(mux, w, r)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, r)
	})
}

// csrf requires a custom header on state-changing API calls. Browsers cannot
// send it cross-site without a CORS preflight, which we never allow.
func csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store") // never cached by Cloudflare or browsers
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && r.Method != http.MethodGet && r.Method != http.MethodHead &&
			r.Header.Get("X-Akkoord") != "1" {
			writeErr(w, http.StatusForbidden, "missing X-Akkoord header")
			return
		}
		next.ServeHTTP(w, r)
	})
}

type ctxKey struct{}
type bandKey struct{}

func member(r *http.Request) store.Member { return r.Context().Value(ctxKey{}).(store.Member) }

// bandOf is the band a request names (/api/b/{slug}/…), "" for none: then the
// band this device used last (or the account's only band).
// ownMember: on a path without a band, owner ("ws.member") is another
// member of the same account.
func (s *server) ownMember(r *http.Request, m store.Member, owner string) bool {
	if bandOf(r) != "" {
		return false
	}
	ms, err := s.st.AccountMembers(r.Context(), m.Account)
	if err != nil {
		return false
	}
	for _, x := range ms {
		if fmt.Sprintf("%d.%d", x.Workspace.ID, x.ID) == owner {
			return true
		}
	}
	return false
}

func contextBG() context.Context { return context.Background() }

func bandOf(r *http.Request) string { v, _ := r.Context().Value(bandKey{}).(string); return v }

// bandPrefix turns /api/b/{slug}/rest into /api/rest with the band in the
// context, so every handler stays as it is and scopes by member(r). The slug
// grants nothing: auth checks that the session's account is a member.
func bandPrefix(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rest, ok := strings.CutPrefix(r.URL.Path, "/api/b/")
		if !ok {
			next.ServeHTTP(w, r)
			return
		}
		slug, tail, _ := strings.Cut(rest, "/")
		if !validSlug(slug) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		r2 := r.Clone(context.WithValue(r.Context(), bandKey{}, slug))
		r2.URL.Path = "/api/" + tail
		r2.URL.RawPath = ""
		next.ServeHTTP(w, r2)
	})
}

func validSlug(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
			return false
		}
	}
	return true
}

func (s *server) auth(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			writeErr(w, http.StatusUnauthorized, "not logged in")
			return
		}
		m, refreshed, err := s.st.SessionMemberBand(r.Context(), c.Value, deviceLabel(r.UserAgent()), bandOf(r))
		// Signed in, but in no band at all (tiers.go bandlessRoutes): Ik,
		// the person's own Gesprekken (bandlessGesprekRoutes), and for
		// anyone ever let in the whole home as the person (homeRoutes,
		// tier thuis, no member and no band: ownership step 4).
		bandless := errors.Is(err, store.ErrNoMembership)
		// A band that moved to another server (moves.go): its former members
		// are told where it went, with the bundle ids of what they sent; also
		// when it was their only band here.
		if slug := bandOf(r); slug != "" && (err == nil || bandless || errors.Is(err, store.ErrNoBand)) {
			if mv, ok := s.st.MovedFor(r.Context(), slug, m.Account); ok {
				s.writeMoved(w, r, mv, r.URL.Path, m.Account)
				return
			}
		}
		if bandless {
			if !gateHas(bandlessGate, r) && !s.bandlessGesprek(r, m.Account) {
				hm, home := s.homeMember(r, m)
				if !home {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "not in a band", "tier": store.TierNone})
					return
				}
				m = hm
			}
			h(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, m)))
			return
		}
		if errors.Is(err, store.ErrNoBand) { // signed in, but not in that band: like a missing page
			w.Header().Set("X-Akkoord-Band", "gone") // the service worker drops this band's cache
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "not a member of this band", "band": false})
			return
		}
		if errors.Is(err, store.ErrNotFound) {
			clearSession(w, r)
			writeErr(w, http.StatusUnauthorized, "not logged in")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		// A tab can outlive the session cookie (shared rehearsal tablets).
		// Never apply a queued operation to a different logged-in member.
		// Account-wide paths (no band in the URL) are sent by a tab of any of
		// the account's bands: any of its members is the same person.
		if owner := r.Header.Get("X-Akkoord-Owner"); owner != "" && owner != fmt.Sprintf("%d.%d", m.Workspace.ID, m.ID) && !s.ownMember(r, m, owner) {
			writeErr(w, http.StatusUnauthorized, "account changed")
			return
		}
		if refreshed {
			setSession(w, r, c.Value) // sliding expiry: active members never get logged out
		}
		// Tiers (tiers.go): default deny for aanhang and for someone still
		// waiting for approval; band management is for lids.
		// The account's home (tiers.go homeRoutes) stays open to anyone the
		// server let in, as the person, whatever the open band's tier.
		home := false
		if isCoach(m) && gateHas(coachGate, r) { // a coach: no votes, money or line-up (tierrules.go)
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "not for a coach", "tier": m.Tier, "coach": true})
			return
		}
		if !memberAllows(m, r) {
			tier := m.Tier
			if m, home = s.homeMember(r, m); !home {
				writeJSON(w, http.StatusForbidden, map[string]any{"error": "not for your tier", "tier": m.Tier})
				return
			}
			// The Prikbord and Muzikanten are for musicians (tiers.go
			// musicianRoutes), account-wide: from an aanhang tab only for a
			// lid or invaller of another band, or with the Muzikantkaart on.
			if tier == store.TierAanhang && gateHas(musicianGate, r) && !s.st.Musician(r.Context(), m.Account) {
				writeJSON(w, http.StatusForbidden, map[string]any{"error": "for musicians: put your Muzikantkaart on", "tier": tier, "musician": false})
				return
			}
		}
		// A draft band (draftgate.go, M36) reaches nobody outside until the admin approves.
		if !home && s.draftRefused(w, r, m.Workspace.ID) {
			return
		}
		// A read-only band (paused by the admin, or its plan expired;
		// admin.go) refuses every change; reads, playback, export and the
		// person's own things (sign-in, settings, leaving) still work.
		// A resting band (lineup.go) still takes its wake votes and the directory choice.
		// Every read-only band keeps talking (tiers.go talkGate).
		// A band moving to another server (moves.go) takes nothing at all,
		// also no wake vote: it is writable on one server at a time.
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !home {
			if bs := s.st.BandStatusOf(r.Context(), m.Workspace.ID); bs.State == store.BandReadonly &&
				(bs.Reason == store.ReasonMove && !gateHas(moveGate, r) || bs.Reason != store.ReasonMove && !gateHas(wachtGate, r) && !gateHas(restGate, r) && !gateHas(talkGate, r)) {
				writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band is read-only", "readonly": true, "reason": bs.Reason, "message": bs.Note, "move": bs.Move})
				return
			}
		}
		if r.Method == http.MethodGet {
			h(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, m)))
			return
		}
		rec := &recorder{ResponseWriter: w}
		h(rec, r.WithContext(context.WithValue(r.Context(), ctxKey{}, m)))
		// Tell the rest of the band something changed, so open pages refresh now.
		if t := topicOf(r.URL.Path); t != "" && !home && rec.status >= 200 && rec.status < 300 { // home: the person's own, no band to tell
			if (t == "recordings" || t == "songs") && s.ffEnabled() {
				s.jobs.signal()
			}
			allow := rec.audience
			if (t == "recordings" || t == "margin") && !rec.audSet {
				allow = func(id int64) bool { return id == m.ID } // default deny: a private round, an own note stays private
			}
			ev := liveEvent{Type: "changed", Topic: t, Path: r.URL.Path, By: m.DisplayName, Member: m.ID, Client: clientID(r), Deleted: r.Method == http.MethodDelete, aanhang: rec.aanhang}
			if t == "settings" { // the person's own settings: their pages in every band
				s.hub.publishAccount(m.Account, ev)
			} else {
				s.hub.publishTo(m.Workspace.ID, ev, allow)
			}
		}
	})
}

// secure reports whether the visitor's connection is HTTPS. Behind Cloudflare
// the origin may be reached over plain HTTP, so trust its CF-Visitor header too.
// The service only listens on localhost behind the proxy, so these headers
// can't be forged by visitors directly.
func secure(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" ||
		strings.Contains(r.Header.Get("CF-Visitor"), `"https"`)
}

func setSession(w http.ResponseWriter, r *http.Request, token string) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/",
		MaxAge: 400 * 24 * 3600, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode,
	})
}

func clearSession(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode,
	})
}

// ---------- JSON helpers ----------

const maxBody = 512 << 10

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := dec.Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

// writeProblem preserves the existing error string and adds a stable reason
// when several validation failures share a status and need different advice.
func writeProblem(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{"error": message, "code": code})
}

func serverErr(w http.ResponseWriter, err error) {
	if store.IsFenced(err) { // a write reached a band fenced for a move (db/fence.go)
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band is read-only", "readonly": true, "reason": store.ReasonMove})
		return
	}
	// The request id ties the member's error (Probleem melden keeps it) to
	// this line (A2 OPR-14); the route is the mux pattern, never the path.
	id := w.Header().Get(requestHeader)
	slog.Error("request failed", "request", id, "route", requestRoute(id), "err", err)
	writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error", "request": id})
}
