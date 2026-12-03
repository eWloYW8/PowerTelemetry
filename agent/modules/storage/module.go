package storage

import (
	"time"

	"github.com/eWloYW8/PowerTelemetry/config"
)

type Module struct {
	collector  *Collector
	controller *Controller
	intervals  config.ReportConfig
}

const defaultInterval = 5 * time.Second

func New(intervals config.ReportConfig) *Module {
	return NewWithHostRoot(intervals, "")
}

func NewWithHostRoot(intervals config.ReportConfig, hostRoot string) *Module {
	return &Module{
		collector:  newCollector(hostRoot),
		controller: NewController(),
		intervals:  intervals,
	}
}

func (m *Module) Registration() any {
	if m == nil {
		return nil
	}
	return toPBModuleRegistration(&Registration{
		Collectors: []CollectorSpec{{
			Category: string(Category),
			Interval: m.intervals.Interval(string(Category), defaultInterval).String(),
		}},
		StaticDisks: m.collector.StaticDisks(),
	})
}

func (m *Module) Name() string {
	return "storage"
}
