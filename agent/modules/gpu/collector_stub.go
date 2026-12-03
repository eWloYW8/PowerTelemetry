//go:build !linux || (!amd64 && !arm64) || !cgo

package gpu

import (
	"fmt"
)

type Collector struct{}

func NewCollector() (*Collector, error) {
	return &Collector{}, fmt.Errorf("NVML requires Linux amd64 or arm64 with cgo")
}

func (g *Collector) Enabled() bool {
	return false
}

func (g *Collector) StaticInfo() []StaticInfo {
	return nil
}

func (g *Collector) CollectFast() (*FastMetrics, error) {
	return &FastMetrics{}, nil
}
