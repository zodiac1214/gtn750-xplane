# make install-gtn750    build the plugin and put it, with the 3D unit, in the test aircraft
# make uninstall-gtn750  take both out again
# Another aircraft: make install-gtn750 AIRCRAFT="/path/to/X-Plane 12/Aircraft/My Plane"
AIRCRAFT ?= /Volumes/storage/X-Plane 12/Aircraft/Cessna 172 SP - G5

PLATFORM := $(if $(filter Darwin,$(shell uname -s)),mac_x64,lin_x64)
PLUGIN = $(AIRCRAFT)/plugins/GTN750
OBJECTS = GTN750.obj GTN750_ALB.png GTN750_NRM.png GTN750_LIT.png

.PHONY: build-gtn750 check-aircraft install-gtn750 uninstall-gtn750

build-gtn750:
	cmake -S plugin -B build/plugin -DCMAKE_BUILD_TYPE=Release
	cmake --build build/plugin -j8 --target GTN750
	plugin/package.sh build/plugin/GTN750.xpl build/dist $(PLATFORM)

check-aircraft:
	@ls "$(AIRCRAFT)"/*.acf >/dev/null 2>&1 || { echo "No aircraft in: $(AIRCRAFT)"; exit 1; }
	@! pgrep -x X-Plane >/dev/null || { echo "Quit X-Plane first: it has the plugin loaded."; exit 1; }

# Keeps the plugin's settings.txt and panel-key.txt. Never touches the .acf.
install-gtn750: check-aircraft build-gtn750
	mkdir -p "$(PLUGIN)" "$(AIRCRAFT)/objects"
	rsync -a --delete --exclude=/settings.txt --exclude=/panel-key.txt build/dist/GTN750/ "$(PLUGIN)/"
	cd 3D && cp $(OBJECTS) "$(AIRCRAFT)/objects/"
	@echo
	@echo "Installed in: $(AIRCRAFT)"
	@echo "Plane Maker: Standard > Objects, add objects/GTN750.obj, and tick its 'clickable' box."

uninstall-gtn750: check-aircraft
	rm -rf "$(PLUGIN)"
	cd "$(AIRCRAFT)/objects" && rm -f $(OBJECTS)
