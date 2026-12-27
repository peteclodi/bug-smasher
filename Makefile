# Bug Smasher - Makefile

SHELL := /bin/bash
export PATH := $(HOME)/.cargo/bin:$(PATH)
.DEFAULT_GOAL := help

.PHONY: help list-targets completion check-ports verify-ports install-hooks \
	install ssl \
	dev-backend dev-backend-https dev-frontend storybook watch watch-backend watch-frontend watch-mcp \
	status stop \
	build build-wasm build-rust build-backend build-frontend build-mcp \
	test test-ts test-rust test-storybook test-e2e \
	lint typecheck format format-check check \
	deploy deploy-dev \
	clean

##@ General

help: ## Show this grouped list of targets
	@awk 'BEGIN {FS = ":.*## *"; printf "\n\033[1mBug Smasher\033[0m — Available Targets\n"} \
		/^[a-zA-Z0-9_.-]+:.*##/ { printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2 } \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) }' $(MAKEFILE_LIST)
	@echo ""

list-targets: ## Print all target names (for shell completion)
	@awk -F: '/^[a-zA-Z0-9_.-]+:.*##/ { print $$1 }' $(MAKEFILE_LIST)

completion: ## Output bash target completion script (eval "$(make -s completion)")
	@printf '%s\n' \
		'_make_target_completion() {' \
		'  local cur dir="." file="" i' \
		'  cur="$${COMP_WORDS[COMP_CWORD]}"' \
		'  for ((i=1; i<COMP_CWORD; i++)); do' \
		'    case "$${COMP_WORDS[i]}" in' \
		'      -C|--directory) dir="$${COMP_WORDS[i+1]}"; ((i++)) ;;' \
		'      -f|--file|--makefile) file="$${COMP_WORDS[i+1]}"; ((i++)) ;;' \
		'    esac' \
		'  done' \
		'  if [[ -z "$$file" ]]; then' \
		'    for cand in GNUmakefile makefile Makefile; do' \
		'      if [[ -f "$$dir/$$cand" ]]; then file="$$dir/$$cand"; break; fi' \
		'    done' \
		'  elif [[ "$$file" != /* ]]; then' \
		'    file="$$dir/$$file"' \
		'  fi' \
		'  [[ -f "$$file" ]] || return 0' \
		'  local targets' \
		'  targets=$$(awk -F: '\''/^[a-zA-Z0-9_.-]+:([^=]|$$)/ && $$1 !~ /^\./ { print $$1 }'\'' "$$file")' \
		'  COMPREPLY=( $$(compgen -W "$$targets" -- "$$cur") )' \
		'}' \
		'complete -F _make_target_completion make'

##@ Setup

install: ## Install npm dependencies
	npm ci

install-hooks: ## Configure native Git hooks (.githooks/pre-commit)
	git config core.hooksPath .githooks && chmod +x .githooks/pre-commit

check-ports: ## Verify ports.json has no collisions or range violations
	node scripts/verify-ports.mjs

verify-ports: check-ports ## Alias for check-ports

ssl: ## Generate local mkcert TLS certificates (.certs/localhost.pem)
	./scripts/setup-ssl.sh

##@ Development

dev-backend: ## Start Fastify backend in watch mode
	FIREBASE_PROJECT_ID=$${FIREBASE_PROJECT_ID:-bug-smasher-ce9fb} npx tsx watch apps/backend/src/index.ts

dev-backend-https: ## Start Fastify backend over HTTPS using local mkcert certs
	@test -f .certs/localhost.pem && test -f .certs/localhost-key.pem || ./scripts/setup-ssl.sh
	FIREBASE_PROJECT_ID=$${FIREBASE_PROJECT_ID:-bug-smasher-ce9fb} TLS_CERT_PATH=.certs/localhost.pem TLS_KEY_PATH=.certs/localhost-key.pem npx tsx watch apps/backend/src/index.ts

dev-frontend: ## Start Angular frontend dev server over HTTPS (PORT / AI_PORT_MODE / BE_PORT)
	@test -f .certs/localhost.pem && test -f .certs/localhost-key.pem || ./scripts/setup-ssl.sh
	npm run build --workspace=@bug-smasher/shared --workspace=@bug-smasher/web-sdk
	@FE_PORT="$${PORT:-$$(node -e "const p=require('./ports.json');const ai=Boolean(process.env.AI_PORT_MODE||process.env.AGENT);console.log(ai?(p.apps.frontend.aiPort??p.apps.frontend.port):p.apps.frontend.port)")}"; \
	BE_PORT_VAL="$${BE_PORT:-$$(node -e "console.log(require('./ports.json').apps.backend.port)")}"; \
	echo "Starting frontend on https://127.0.0.1:$$FE_PORT (BE_PORT=$$BE_PORT_VAL)"; \
	BE_PORT="$$BE_PORT_VAL" npm exec --workspace=@bug-smasher/admin-web -- ng serve --port "$$FE_PORT"

storybook: ## Start Storybook dev server (reads ports.json, override via PORT / AI_PORT_MODE)
	@SB_PORT="$${PORT:-$$(node -e "const p=require('./ports.json');const ai=Boolean(process.env.AI_PORT_MODE||process.env.AGENT);console.log(ai?(p.apps.storybook.aiPort??p.apps.storybook.port):p.apps.storybook.port)")}"; \
	echo "Starting Storybook on http://127.0.0.1:$$SB_PORT"; \
	npm exec --workspace=@bug-smasher/admin-web -- storybook dev -p "$$SB_PORT"

status: ## Check local dev server listeners on governed ports.json ports
	@node -e "const net=require('node:net'),p=require('./ports.json');const checks=[];for(const[name,cfg]of Object.entries(p.apps)){for(const[label,port]of[['default',cfg.port],['ai',cfg.aiPort]]){if(!port)continue;checks.push(new Promise(r=>{const s=net.createConnection({host:cfg.host||'127.0.0.1',port});s.setTimeout(300);s.on('connect',()=>{s.destroy();r([name,label,port,'UP'])});s.on('error',()=>r([name,label,port,'DOWN']));s.on('timeout',()=>{s.destroy();r([name,label,port,'DOWN'])})}))}}Promise.all(checks).then(rows=>{for(const[n,l,port,st]of rows)console.log(n.padEnd(10),l.padEnd(8),String(port).padEnd(6),st)})"

stop: ## Stop local processes listening on governed ports.json ports
	@for port in $$(node -e "const p=require('./ports.json');for(const cfg of Object.values(p.apps)){console.log(cfg.port);if(cfg.aiPort)console.log(cfg.aiPort)}"); do \
		pids="$$(lsof -ti "tcp:$$port" 2>/dev/null || true)"; \
		if [ -n "$$pids" ]; then echo "Stopping port $$port (PID $$pids)"; kill $$pids 2>/dev/null || true; fi; \
	done

watch: ## Watch and continuously rebuild all TypeScript workspaces
	npx tsc -b --watch --preserveWatchOutput

watch-backend: ## Watch and continuously rebuild shared + backend on file changes
	npx tsc -b apps/backend --watch --preserveWatchOutput

watch-frontend: ## Watch and continuously rebuild Angular frontend on file changes
	npm exec --workspace=@bug-smasher/admin-web -- ng build --watch --configuration development

watch-mcp: ## Watch and continuously rebuild shared + mcp-stdio on file changes
	npx tsc -b packages/mcp-stdio --watch --preserveWatchOutput

##@ Build

build: ## Build WASM collector and all npm workspaces
	$(MAKE) build-wasm && npm run build

build-wasm: ## Build Rust/WASM collector package
	wasm-pack build crates/bug-smasher-wasm --target web --release

build-rust: ## Build Rust workspace (release)
	cargo build --workspace --release

build-backend: ## Build shared and backend API workspaces
	npm run build --workspace=@bug-smasher/shared --workspace=@bug-smasher/api

build-frontend: ## Build shared, web-sdk, and frontend workspaces
	npm run build --workspace=@bug-smasher/shared --workspace=@bug-smasher/web-sdk --workspace=@bug-smasher/admin-web

build-mcp: ## Build shared and mcp-stdio workspaces
	npm run build --workspace=@bug-smasher/shared --workspace=@bug-smasher/mcp-stdio

##@ Testing

test: ## Run Vitest and Cargo tests
	npm run test && cargo test --workspace

test-ts: ## Run Vitest unit/integration tests
	npm run test

test-rust: ## Run Cargo workspace tests
	cargo test --workspace

test-storybook: ## Run headless Storybook interaction tests
	npm run test:storybook

test-e2e: ## Run Playwright E2E tests
	npm run test:e2e

##@ Quality

lint: ## Run ESLint and cargo clippy
	npm run lint && cargo clippy --workspace --all-targets -- -D warnings

typecheck: ## Run TypeScript and Rust type checking
	npm run typecheck && cargo check --workspace --all-targets

format: ## Format TypeScript and Rust files
	npm run format && cargo fmt --all

format-check: ## Check TypeScript and Rust formatting
	npm run format:check && cargo fmt --all -- --check

check: lint typecheck test format-check build ## Run lint, typecheck, test, format-check, and build

##@ Deployment

deploy: ## Deploy backend and frontend via infra/deploy.sh
	./infra/deploy.sh

deploy-dev: deploy ## Alias for deploy (dev/staging target bug-smasher-ce9fb)

##@ Cleanup

clean: ## Remove build, WASM, and test artifacts
	rm -rf packages/*/dist apps/backend/dist apps/frontend/dist apps/frontend/.angular crates/bug-smasher-wasm/pkg playwright-report test-results .local-logs
