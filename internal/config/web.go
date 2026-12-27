package config

import (
	"encoding/json"
	"errors"
	"os"
)

func webPath(name string) (string, error) {
	switch name {
	case "admin", "preferences", "favorites", "users":
		return file("web-" + name + ".json")
	}
	return "", os.ErrInvalid
}

func ReadWeb(name string, v any) error {
	path, err := webPath(name)
	if err != nil {
		return err
	}
	data, err := readFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

func SaveWeb(name string, v any) error {
	path, err := webPath(name)
	if err != nil {
		return err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, b)
}

func validUserID(id string) bool {
	if len(id) == 0 || len(id) > 64 {
		return false
	}
	for _, r := range id {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return false
		}
	}
	return true
}

func userWebPath(userID, name string) (string, error) {
	if name != "preferences" || !validUserID(userID) {
		return "", os.ErrInvalid
	}
	return file("web-" + name + "-" + userID + ".json")
}

// ReadWebUser loads one user's settings. A missing file keeps the defaults in v.
func ReadWebUser(userID, name string, v any) error {
	path, err := userWebPath(userID, name)
	if err != nil {
		return err
	}
	data, err := readFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

func SaveWebUser(userID, name string, v any) error {
	path, err := userWebPath(userID, name)
	if err != nil {
		return err
	}
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, b)
}

func RemoveWebUser(userID, name string) error {
	path, err := userWebPath(userID, name)
	if err != nil {
		return err
	}
	err = removeFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
