package amdgpu

import (
	"time"

	"github.com/eWloYW8/PowerTelemetry/config"
)

type Module struct {
	collector  *Collector
	controller *Controller
	intervals  config.ReportConfig
}

const defaultFastInterval = 100 * time.Millisecond

func New(intervals config.ReportConfig) (*Module, error) {
	return NewWithHostRoot(intervals, "")
}

func NewWithHostRoot(intervals config.ReportConfig, hostRoot string) (*Module, error) {
	collector, err := newCollector(hostRoot)
	if collector == nil {
		collector = &Collector{}
	}
	return &Module{
		collector:  collector,
		controller: NewController(collector),
		intervals:  intervals,
	}, err
}

func NewCollector() (*Collector, error) {
	return newCollector("")
}

func (m *Module) Registration() any {
	if m == nil || m.collector == nil || !m.collector.Enabled() {
		return nil
	}
	return toPBModuleRegistration(&Registration{
		Static: m.collector.StaticInfo(),
		Collectors: []CollectorSpec{
			{Category: string(CategoryFast), Interval: m.intervals.Interval(string(CategoryFast), defaultFastInterval).String()},
		},
		Controllers: []ControllerSpec{
			{Type: string(CommandSetClockRange)},
			{Type: string(CommandSetPowerCap)},
		},
	})
}

func (m *Module) Name() string {
	return "amdgpu"
}
