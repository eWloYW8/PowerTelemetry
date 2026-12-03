package memory

import "github.com/eWloYW8/PowerTelemetry/api"

const Category api.MetricCategory = "memory"

type CollectorSpec struct {
	Category string
	Interval string
}

type StaticInfo struct {
	TotalBytes uint64
}

type Registration struct {
	Static     StaticInfo
	Collectors []CollectorSpec
}

type Metrics struct {
	UsedBytes      uint64
	FreeBytes      uint64
	AvailableBytes uint64
	CachedBytes    uint64
	BuffersBytes   uint64
	SampledAtNano  int64
}
