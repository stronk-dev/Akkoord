package main

// frameworksEnv: the defaults of -frameworks-api and -frameworks-token-file
// from the environment (A2 OPR-15), so a Compose setup can pin the video
// connector and keep its token in a secret file without editing the
// command line. An explicit flag still wins. The token itself never comes
// from the environment: only the path of the file that holds it.
func frameworksEnv(getenv func(string) string) (api, tokenFile string) {
	return getenv("AKKOORD_FRAMEWORKS_API"), getenv("AKKOORD_FRAMEWORKS_TOKEN_FILE")
}
