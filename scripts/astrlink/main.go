// Build inside the pinned Magpie source tree, alongside its internal packages.
package main

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/yetone/magpie/internal/pii/guard"
)

func main() {
	threshold, err := strconv.ParseFloat(os.Args[1], 64)
	if err != nil || !(threshold >= guard.Floor && threshold <= 1) {
		os.Exit(2)
	}
	var texts []string
	if json.NewDecoder(io.LimitReader(os.Stdin, 32<<20)).Decode(&texts) != nil {
		os.Exit(3)
	}
	binary, err := os.Executable()
	if err != nil {
		os.Exit(4)
	}
	model, err := guard.Load(filepath.Dir(binary))
	if err != nil {
		os.Exit(5)
	}
	defer model.Close()
	// Return only replacements, indexed by position. Do not log the input.
	changes := make(map[int]string)
	for i, text := range texts {
		var output strings.Builder
		cursor := 0
		for _, span := range model.Find(text) {
			// Keep ordinary documentation links usable. Credentials in URLs
			// are already handled by the rule pass before local inference.
			if span.Score < threshold || span.Label == "url" {
				continue
			}
			if span.Start > cursor {
				output.WriteString(text[cursor:span.Start])
			}
			output.WriteString("[" + strings.ToUpper(span.Label) + "]")
			cursor = max(cursor, span.End)
		}
		if cursor > 0 {
			output.WriteString(text[cursor:])
			changes[i] = output.String()
		}
	}
	if json.NewEncoder(os.Stdout).Encode(changes) != nil {
		os.Exit(6)
	}
}
